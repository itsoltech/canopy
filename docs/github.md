# Konto GitHub i pull requesty

Status (2026-12-29, kod źródłowy). [Wykrywanie PR-ów z gałęzi](#5-wykrywanie-i-reguły-powiązań)
działa wyłącznie dla jednoznacznego aktywnego właściciela dedykowanego worktree zarządzanego przez Canopy.
Współdzielony checkout workspace’u, zewnętrzne worktree oraz worktree używane przez kilka aktywnych
rodzin wątków nadal obsługują powiązania z wyniku narzędzia, tworzenia PR z wątku, `link_pull_request`
i ręcznego **Link pull request**. Istniejące automatyczne obserwacje powiązań wyłącznie z gałęzi
w niejednoznacznych checkoutach kończą się bez budzenia agenta, zachowując powiązania i tombstone’y.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-20, kod źródłowy). [Automatyczne powiadomienia o PR-ach](#10-powiązania-z-istniejącymi-funkcjami)
trafiają raz do głównego agenta, także gdy PR wykryto u subagenta.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-20, kod źródłowy). W webie i Desktopie [odświeżanie PR-a w tle](#polling-bez-webhooków)
pozostawia menu akcji dostępne i nie włącza animacji przycisku odświeżania.

Status (2026-12-20, kod źródłowy). [Archiwizacja po merge](#automatyczna-archiwizacja-po-merge)
czeka też na zakończenie pracy w samodzielnych wątkach uruchomionych przez wątek
źródłowy na tym samym gatewayu. Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-20, kod źródłowy). Gateway [sprawdza zmiany obserwowanych PR-ów](#polling-bez-webhooków)
jednym odczytem wersji między terminami odświeżeń. [Logowanie kodem](#device-flow)
planuje kolejne sprawdzenie według terminów oczekujących prób.

Status (2026-12-17, kod źródłowy). Gateway odświeża powiązania wątków z PR-ami
partiami i pomija usunięte wątki. W SQLite przy sprawdzaniu limitu cache odczytuje
rozmiar zapisanego JSON bez konwersji kolumny tekstowej. Limity i retencja pozostają bez zmian.

Status (2026-12-14, kod źródłowy). [Automations](#pull-requesty-w-automations)
obsługuje zmiany stanu pull requestów, wyników CI i review w projektach właściciela.

Status (2026-12-13, kod źródłowy). Na iOS i Androidzie w menu **Tools**
można przeglądać zgłoszenia i pull requesty projektów, otworzyć powiązany
wątek lub zacząć nowy. [Listy na telefonie](#listy-na-telefonie)

Status (2026-12-12, kod źródłowy). Issues pokazuje powiązane z wątkiem pull requesty i ich CI. Odczyt historii nie uruchamia wykrywania PR-ów.

Status gałęzi rozwojowej (2026-12-12). Listy Pull requests i Issues
odtwarzają strony GraphQL z SQLite, również po restarcie gatewaya. Starsze
wyniki można przeglądać podczas odświeżania w tle.
[Lista pull requestów projektów](#lista-pull-requestów-projektów)

Status gałęzi rozwojowej (2026-12-11). **Retry** w selektorze **Link pull
request** sprawdza aktualny dostęp w GitHub. Otwarty selektor robi to też po
powrocie z **Manage access**. [Selektor repozytorium](#picker-repozytorium-przy-linkowaniu)

Status gałęzi rozwojowej (2026-12-07). Gateway i BFF udostępniają listę pull
requestów z aktywnych workspace’ów oraz otwieranie PR-u bez wątku. Kontrakt
listy w wersji 2 filtruje po stronie gatewaya (zaangażowanie, review, checki,
powiązanie z wątkiem, repozytorium), zwraca ustrukturyzowane diagnozy źródeł
oraz serwuje dane z cache w tle odświeżanym bez czekania (stale-while-revalidate).
[Lista pull requestów projektów](#lista-pull-requestów-projektów)

Status gałęzi rozwojowej (2026-12-07). Wspólny planer dostępu do API GitHub
nadaje pierwszeństwo interakcjom i pierwszym stronom list, a błąd 403/404
jednego repozytorium unieważnia wyłącznie jego cache.
[Limity i ponowienia](#limity-i-ponowienia)

Status gałęzi rozwojowej (2026-12-07). Web i Desktop mają widok szyny
**Pull requests** z listą PR-ów projektów w pasku bocznym, filtrami i akcją
**Review in thread**. Pasek boczny ma stały układ trzech stref: wyszukiwanie
z filtrami, przewijaną listę i przypięty pasek stanu. Widok działa przy
wyłączonym module Threads. [Widok Pull requests](#widok-pull-requests)

Status gałęzi rozwojowej (2026-12-07). W webie i Desktopie konta GitHub są na stronie
**Connectors → GitHub** (`/connectors/github`), a nie w Settings. Stary adres
`/settings/github` prowadzi tam z zachowaniem kotwicy. Mobile zachowuje Settings → GitHub.

Status (2026-12-04, kod źródłowy). Gateway składa obsługę kont, pull requestów, wykrywania i obserwacji CI w [GitHubService](../apps/gateway/src/github/service.ts). Szyna agentów przekazuje narzędzia obserwacji do [modułu GitHub](../apps/gateway/src/github/pr-check-watches.ts).

Status (2026-11-28): po jednym logowaniu do GitHub właściciel może przyznać projektom
i botom dostęp do wybranych repozytoriów. Odczyt jest domyślny. Zapis wymaga
osobnego włączenia przy repozytorium. Dostępność w kanałach określa [promocja wydań](release.md).

Status (2026-12-03, kod źródłowy): web i desktop odświeżają otwartą stronę listy PR w BFF i dostają nową rewizję przez SSE (§3).

Status (2026-12-03, kod źródłowy): lista powiązanych PR odświeża też wygasłe
podsumowania scalonych lub zamkniętych PR-ów, jeśli GitHub ostatnio zgłaszał
oczekujące checki (§3). Wynik trafia do popovera w sidebarze.

Aktualizacja (2026-11-28): kompozytor nowego i istniejącego wątku wyszukuje pod `#`
zgłoszenia i pull requesty przez konto GitHub wybrane dla repozytorium workspace’u.
Wpisanie numeru, np. `#1386`, obejmuje także zamknięte zgłoszenia i scalone PR.

Aktualizacja (2026-11-28): w ustawieniach GitHub na webie i desktopie lista repozytoriów
płynnie zmienia wysokość podczas rozwijania organizacji, wczytywania wyników i zwijania.
Lista rozwija się po otrzymaniu danych. Przy pobieraniu dłuższym niż 300 ms wskaźnik
pojawia się w nagłówku organizacji. Przy ograniczonym ruchu zmiana wysokości jest natychmiastowa.

Aktualizacja (2026-11-27): odświeżenie listy w tle może zapisać podsumowanie tylko
z odpowiedzi, która nadal znajduje się w cache bieżącej rewizji dostępu (§3). Jawne odświeżenie
strony PR przyjmuje wypełnienie cache zapisane po jego pierwszym odczycie zamiast pobierać ponownie.

Status (2026-11-26): odczyt jobs i logów rozpoznaje workflow wskazany przez check PR-a,
gdy GitHub pomija listę powiązanych PR-ów. Web i desktop pokazują zadania i logi
we wciętych sekcjach (§6).

Status (2026-11-25): natywny mobilny Code pokazuje kompaktowe wiersze diffu z numerami
obu wersji pliku i automatycznym zawijaniem układu Stacked (§8).

Status (2026-11-25) — menu kontekstowe PR w podsumowaniu wątku web i desktop
otwiera PR na GitHubie, odświeża jego stan i pozwala go odpiąć (§3).

Status (2026-11-25): powiązanie nowego PR z wątkiem włącza automatyczne notatki dla agenta
o konflikcie z bazą i zbiorczym wyniku CI. Właściciel może je wyłączyć globalnie albo nadpisać
ustawienie dla projektu (§10). Dostępność według [promocji wydań](release.md).

Status (2026-11-24): zmiana worktree odświeża kontekst Git wątku i zachowuje wcześniejsze powiązania z PR.
Status (2026-11-24): odświeżenie listy PR synchronizuje stan w szczegółach wątku i sidebarze (§3).

Status (2026-11-22): potwierdzanie merge do sprzątania worktree sprawdza dostęp konektora do projektu (§5).
Odświeżenie jednego PR aktualizuje projekcje wątków z aktywnym powiązaniem do tego PR (§3).
Aktualizacja (2026-11-24): widok PR w web i desktopie respektuje Thread width (§7).
**v1 wdrożone**, z powiadamianiem agenta o konfliktach obserwowanego PR i wstrzymywaniem obserwacji
po wyłączeniu modułu Threads: konta GitHub App i jawny fallback PAT, powiązania PR,
pełny odczyt, komentarze i review, lifecycle, metadane, automatyczna archiwizacja wątków
po merge, sterowanie GitHub Actions oraz postęp checków i kroków workflow. Zaimplementowane jest też jawne lokalne
linkowanie PR przez agenta (`link_pull_request`) jako fallback automatycznej detekcji.
W panelu PR web/desktop przyczyna błędu dostawcy pozostaje widoczna obok informacji o ostatnich dostępnych danych. Gdy podsumowanie i sekcje PR wskazują ten sam rozłączony komputer, wspólny przycisk ponawia ich odczyt. Niezależny błąd sekcji ma własną akcję.
Podstawowy zakres jest dostępny w web/desktop/mobile. Dodatkowe oznaczenia checków
w kartach PR i sidebarze oraz podgląd PR w hover card opisane w §7 dotyczą interfejsu web.
Na web/desktop/mobile **Copy code and open GitHub** łączy skopiowanie kodu z otwarciem GitHuba.
Web/desktop renderuje bezpieczny HTML w Markdown (2026-11-15); na `dev` obsługiwany jest
też parametr wersji `u` w adresach awatarów GitHub oraz reaktywny cache list PR
w pamięci BFF. Timeline web/desktop/mobile łączy review z komentarzami inline po identyfikatorach GitHub
i pomija puste karty podsumowań; web/desktop pokazuje fragment kodu przy komentarzu. Gateway współbieżnie odczytuje listę plików i stan Viewed (§6). Dostępność według
promocji kanałów w [release.md](release.md).
Tokeny użytkownika pozostają na gatewayu konta. Właściciel może osobno przyznać agentom
i botom dostęp do konkretnego repozytorium (§2). `link_pull_request` zmienia tylko lokalne powiązanie z wątkiem,
a `watch_pr_checks` obejmuje obserwację checków i konfliktów z gałęzią bazową (§10).

Gdy właściciel wyłączy **Threads**, gateway wstrzymuje wykrywanie PR-ów w jego wątkach, odpytywanie checków i automatyczną archiwizację po merge. Oczekujące powiadomienia CI pozostają w bazie. Po ponownym włączeniu gateway sprawdza aktualny stan PR-ów i dostarcza notatki. Gdy w czasie przerwy upłynął termin obserwacji ustawiony przez agenta, raportuje jej wygaśnięcie. Odświeżanie dostępu do kont GitHub działa niezależnie.

## 1. Wynik i zakres

Użytkownik łączy konto, przypisuje repozytorium, czyta i obsługuje jego PR bez opuszczania Canopy.
Jeden wątek może mieć wiele PR, a jeden PR może należeć do wielu wątków.
Powiązania wykryte z gałęzi i dodane ręcznie mają tę samą prezentację.
**Priorytetem jest brak regresji p95 istniejących operacji.** GitHub nie wchodzi do ścieżki
otwarcia wątku, zapisu zdarzeń, ACK workera ani startu tury.

| Obszar | v1, jednocześnie web/desktop/mobile | Później |
| --- | --- | --- |
| Konto | Wiele kont osobistych i służbowych właściciela, instalacje, wybór konta per repo, istniejący PAT jako fallback | GitHub Enterprise Server, centralny broker poświadczeń |
| Powiązania | Ręczne link/unlink, wykrywanie PR gałęzi, historia powiązań, obsługa forków i stosów | Rozpoznawanie zależności całego stosu niezależnie od gałęzi |
| Czytanie | Summary, pełna stronicowana Timeline, Code, checki i osadzone logi CI z limitami | Artefakty CI, dowolne zakresy commitów |
| Review | Komentarze ogólne i odpowiedzi, inline i zakresy linii w unified/split, pending review, Comment/Approve/Request changes, resolve/unresolve, edycja/usuwanie własnych komentarzy, Viewed z GitHub | Dismiss cudzych reviews, automatyczne publikowanie uwag agenta |
| Cykl PR | Create z gałęzi wątku i szkicem agenta do zatwierdzenia, ready/draft, merge/squash/rebase, auto-merge on/off, update branch, close/reopen | Revert, automatyczne usuwanie gałęzi, zarządzanie całym stosem PR jedną akcją |
| Metadane i CI | Tytuł/opis, request/re-request reviewerów i zespołów, assignees, labels; re-run failed/jobs/run, cancel run, logi checków/jobs | Edycja workflow, sekretów i ustawień repo, uruchamianie dowolnego workflow |
| Praca agenta | Ask a question, Explain this PR, Fix findings in this thread oraz szkic tytułu/opisu Create PR; użytkownik zatwierdza treść i osobno publikuje. Agent może też lokalnie podlinkować PR bieżącego repo przez `link_pull_request` jako fallback po `gh pr create`. Wątek automatycznie otrzymuje konflikty i zbiorcze wyniki CI ([agent-bus.md](agent-bus.md#checki-ci)). | Rozszerzanie katalogu operacji agentów poza narzędzia repozytorium opisane w §2 |

Nie tworzymy klienta git, nowego systemu zgód, własnego hostingu diffów ani mechanizmu
aktualizacji. W panelu PR każda mutacja jest jawną akcją użytkownika, bez ukrytych zapisów przy auth,
odświeżaniu, otwarciu pliku ani odpowiedzi modelu. Włączenie auto-merge jest jawnym zleceniem
przyszłego scalenia przez GitHub. Istniejące narzędzia agentów zachowują osobne granty (§10).

### Punkty oparcia w kodzie

| Istniejący mechanizm | Wykorzystanie w integracji |
| --- | --- |
| `apps/gateway/src/connectors/{accounts,sealing,runtime,oauth}.ts`, `@canopy/db/secrets` | Owner scoping, AES-256-GCM z `CANOPY_SECRETS_KEY`, rotacja, redakcja błędów, odwołanie dostępu i deduplikacja efektów. Bez drugiego magazynu kluczy |
| `connectors/{catalog,auth-methods,sign-in}.ts`, `api/ui-connectors.ts` | Obecny GitHub MCP: PAT lub aplikacja OAuth użytkownika; discovery i PKCE. Nie jest to gotowy GitHub App device flow |
| `apps/worker/src/git/{heads,origin,refs}.ts`, `apps/gateway/src/worktrees/{heads,thread-branches}.ts` | Bieżący checkout i gałąź, odczyty git przez process governor, negocjacja capabilities; nie skan statusu dla każdego PR |
| `apps/gateway/src/api/{ui-service,routed}.ts`, `computers/{remote,mirror-projection}.ts` | Rozszerzenie GatewayService, tras do domu i istniejących luster; ten sam BFF i mobilny Connect |
| `apps/web/src/lib/features/threads/components/{ThreadPanel,ThreadPlacement,ThreadBranch,Composer,MessageComposer}.svelte` | Miejsce listy PR, panel/arkusz szczegółów, zachowanie szkicu i wysyłanie do wątku |

Pozostałe współdzielone elementy: `apps/web/src/lib/shared/ui/markdown/Markdown.svelte`,
`shared/ui/code/DiffLines.svelte`, `features/threads/components/Diff.svelte`,
`features/attachments/draft.svelte.ts` i `apps/gateway/src/core/core-attachments.ts`.
Mobile ma odpowiedniki w `apps/mobile/src/ui/{Diff,DiffContent}.tsx`, `ui/markdown/`,
`features/attachments/useAttachmentDraft.ts` oraz `features/threads/ThreadPanel.tsx`.
`packages/domain/src/shared-query.ts` i `shared-query-events.ts` obsługują współdzielone odczyty.

## 2. GitHub App i konta

### Dostęp projektu i bota do repozytorium

W Connectors → GitHub (mobile: Settings → GitHub) właściciel wybiera **Edit agent access** przy repozytorium, a następnie projekty i boty, które
mogą z niego korzystać. Zakres jest przypisany do konta i liczbowego ID repozytorium
GitHub. Nowy zakres zaczyna się od odczytu. **Allow changes on GitHub** zezwala wszystkim
wybranym odbiorcom tego repozytorium na zapis zgodnie z trybem uprawnień wątku
lub polityką zatwierdzeń bota. Pozostałe repozytoria instalacji wymagają własnego
przydziału. Cofnięcie dostępu obowiązuje również narzędzia widoczne jeszcze w trwającej turze.

Agent może odczytać plik tekstowy, wyświetlić listę zgłoszeń lub PR-ów i pobrać
szczegóły wskazanego numeru. Po włączeniu zapisu może utworzyć zgłoszenie, dodać
komentarz do zgłoszenia lub PR-a i otworzyć PR między gałęziami tego repozytorium.

Gateway wykonuje operacje repozytorium przez API GitHub. Worker dostaje deskryptory
narzędzi i ich wyniki. Granty należą do gatewaya konta. Właściciel może usunąć
przydział również po utracie dostępu instalacji do repozytorium.

To samo konto można wybrać przy imporcie skilla lub marketplace’u z prywatnego
repozytorium. Gateway sprawdza dostęp do repozytorium przy podglądzie i ponownie
przy zatwierdzeniu. [Źródła skilli i pluginów](agent-environment.md)

Istniejące konta GitHub MCP, ich rutyny, zakresy i poświadczenia zachowują
dotychczasowe identyfikatory. Pozwala to dalej używać m.in. narzędzi dodatkowo
udostępnianych przez serwer MCP. Wybranie repozytorium dla nowego zakresu jest
jawną decyzją właściciela. Starsze nadania mogą obejmować inny zestaw repozytoriów
niż instalacja GitHub App.

### Cytaty do wątku

`Send to agent` przy komentarzu, komentarzu inline, podsumowaniu review,
nieudanym checku/jobie i otwartym fragmencie logu dodaje token do composera
wątku przy zapisanym kursorze. Akcja jest dostępna przy hoverze lub fokusie
oraz w menu elementu; na dotyku pozostaje widoczna. Zaznaczenie tekstu
komentarza w web pokazuje `Cite` tak samo jak na osi rozmowy. Podgląd tokenu
pokazuje treść, autora, repozytorium i numer PR, URL, czas oraz plik i linię
komentarza inline. Użytkownik może dopisać własny tekst wokół cytatu i dopiero
potem wysłać wiadomość. Akcja nie wysyła tury samodzielnie.

Źródło jest rozwiązywane wyłącznie w cache gatewaya, po owner/thread/account/
access revision i bieżącym powiązaniu PR. Wysyłanie nie odświeża dostępu ani
danych przez GitHub. Komentarze review zapisują do 8000 znaków diff hunk przy
odczycie panelu. Kontekst trafia do modelu razem z etykietą pochodzenia w miejscu
tokenu. Logi korzystają z istniejącego, zredagowanego cache; brak poświadczeń
i dowolnych URL w tej ścieżce. Mobile używa dotychczasowego tekstowego badge
i edytora fragmentu (`Cite` w menu), bez rozszerzania natywnego menu zaznaczenia.

### Instalacja i autoryzacja to dwie zgody

Administrator instaluje aplikację na koncie osobistym lub organizacji i wybiera repozytoria.
Użytkownik osobno autoryzuje działanie w swoim imieniu. Używamy **user-to-server tokenu**:
efekty są przypisane użytkownikowi, a dostęp jest przecięciem jego praw, praw aplikacji
i wybranych repozytoriów instalacji. Nie używamy tokenu instalacyjnego ani klucza prywatnego
aplikacji na gatewayach użytkowników. `GET /user/installations` i
`GET /user/installations/{installation_id}/repositories` ustalają dostępny katalog.
Publiczne repozytorium bez wybranej instalacji może mieć inne zasady API; Canopy v1 wymaga
zaakceptowanej instalacji oraz jawnego wyboru repozytorium i konta do automatycznego wykrywania.
Brak instalacji pokazuje **Install Canopy**/**Manage repositories**, bez automatycznego fallbacku;
PAT działa dopiero po jawnym wyborze właściciela.
[Zasady tokenów użytkownika](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app).

Oficjalna aplikacja **Canopy by IT SOL** jest zarejestrowana i zainstalowana w `itsoltech`:
App ID **`5696311`**, slug **`canopy-by-it-sol`**,
[strona aplikacji](https://github.com/apps/canopy-by-it-sol),
publiczny Client ID **`Iv23liqSybfDzvusCyjP`**. Webhook jest nieaktywny, bez zdarzeń.
Nie istnieje client secret ani private key i ten przepływ nigdy ich nie używa.

| Uprawnienie repozytorium | Przyznane | Uzasadnienie i zakres użycia |
| --- | --- | --- |
| Metadata | Read, obowiązkowe | Tożsamość repozytorium i dostęp instalacji |
| Pull requests | Read and write | Create, ready/draft, close/reopen, tytuł/opis, reviews/inline/resolve, request/re-request użytkowników i zespołów, Viewed oraz auto-merge |
| Contents | Read and write | Odczyt commitów/plików oraz merge i update branch przez API GitHub; update wymaga write także do head repo, również forka |
| Issues | Read and write | Wyszukiwanie zgłoszeń pod `#` w kompozytorze, etykiety i osoby przypisane do PR przez Issues API oraz komentarze ogólne |
| Actions | Read and write | Odczyt runs/jobs/logów, ponowienie joba, nieudanych jobów lub całego run oraz cancel run |
| Checks | Read | Check runs/suites, output i adnotacje, także od zewnętrznych dostawców |
| Commit statuses | Read | Starsze statusy commitów, uzupełniające check runs |
| Merge queues (`merge_queues`) | Read and write | Scalanie w repozytoriach wymagających kolejki; bez omijania queue lub branch protection |
| Deployments (`deployments`) | Read | Statusy wdrożeń i preview links przy checkach. Przyznane dla przyszłych funkcji; nieużywane do czasu implementacji |
| Environments (`environments`) | Read | Nazwy i powiązania środowisk dla statusów wdrożeń i preview links. Przyznane dla przyszłych funkcji; nieużywane do czasu implementacji |
| Code scanning alerts (`security_events`) | Read | Findings code scanning jako dodatkowe źródło dla Fix findings. Przyznane dla przyszłych funkcji; nieużywane do czasu implementacji |
| Dependabot alerts (`vulnerability_alerts`) | Read | Findings Dependabot jako dodatkowe źródło dla Fix findings. Przyznane dla przyszłych funkcji; nieużywane do czasu implementacji |
| Discussions (`discussions`) | Read and write | Przyszła obsługa dyskusji repozytorium. Przyznane dla przyszłych funkcji; nieużywane do czasu implementacji |

| Uprawnienie organizacji | Przyznane | Uzasadnienie i zakres użycia |
| --- | --- | --- |
| Members (`members`) | Read | Pickery osób i zespołów dla reviewerów; później podpowiedzi wzmianek. Bez zmiany członkostwa lub zespołów |
| Projects (`organization_projects`) | Read and write | Przyszła obsługa tablic Projects. Przyznane dla przyszłych funkcji; nieużywane do czasu implementacji |

Account permissions: **brak**. Przyznane prawa nie rozszerzają allowlisty operacji Canopy.
Moduł kont korzysta z tożsamości użytkownika i katalogu instalacji/repozytoriów;
katalog członków i zespołów obsługuje wybór reviewerów. Wdrożenia, środowiska,
alerty, dyskusje i Projects pozostają poza allowlistą v1.

**Contents: write zwiększa ryzyko kradzieży tokenu:** technicznie pozwala modyfikować kod
w wybranych repozytoriach. Canopy nie wykonuje nim git push ani zapisu plików/refów przez API;
allowlista dopuszcza tylko serwerowe merge i update branch. Te akcje zmieniają historię na GitHub,
nie lokalny checkout. Nie pobieramy Workflows: write, Administration ani uprawnień do e-mail.
Checks: write nie jest potrzebne i nie daje prawa do ponawiania dowolnego zewnętrznego CI.
Members: read uzupełnia pickery reviewerów o osoby i zespoły organizacji.
Bez tego prawa, również dla PAT, pozostają bieżące przypisania i podpowiedzi dostępnych
współpracowników repozytorium oraz osób, które już wykonały review. Nie ma dowolnego wpisywania
loginów ani tworzenia zespołów; GitHub ponownie sprawdza dostęp wybranych osób i zespołów.
Zakres v1 nie obejmuje osobnych funkcji Discussions, Projects ani dodatkowych źródeł alertów
i wdrożeń; ich nadane uprawnienia pozostają niewykorzystane do osobnej implementacji.
Faktycznie dostępne akcje nadal wynikają z praw użytkownika,
instalacji i repo. Dla GitHub App brak Actions: write wyłącza sterowanie CI z wyjaśnieniem.
PAT nie udostępnia pełnej introspekcji fine-grained permissions: odczyt roli repozytorium nie
potwierdza Actions: write. Ostateczna odmowa GitHub pozostaje błędem receiptu z wyjaśnieniem,
bez próby innym kontem ani ponowienia zapisu.
[Komentarze i wymagane prawa](https://docs.github.com/en/rest/issues/comments#create-an-issue-comment),
[merge i update branch](https://docs.github.com/en/rest/pulls/pulls),
[reviewerzy](https://docs.github.com/en/rest/pulls/review-requests),
[re-run](https://docs.github.com/en/rest/actions/workflow-runs#re-run-a-workflow),
[logi](https://docs.github.com/en/rest/actions/workflow-jobs#download-job-logs-for-a-workflow-run).

### Device flow

1. **Connectors → GitHub → Connect account** (mobile: Settings → GitHub account) wybiera komputer przechowujący konto.
   Gateway rozpoczyna `POST https://github.com/login/device/code` z publicznym client ID.
2. UI pokazuje kod użytkownika, termin ważności i **Cancel**. **Copy code and open GitHub**
   kopiuje kod do schowka i otwiera zweryfikowany adres GitHuba. Użytkownik wkleja kod
   i zatwierdza autoryzację na GitHubie. Kod można zaznaczyć i skopiować ręcznie, także po
   odmowie dostępu do schowka. **Open GitHub** otwiera stronę bez zapisu do schowka.
   `device_code` pozostaje zaszyfrowany w gatewayu; UI dostaje osobny identyfikator próby,
   `user_code`, URL i stan.
3. Gateway odpytuje `POST https://github.com/login/oauth/access_token`, respektując zwrócone
   `interval`, `authorization_pending` i `slow_down` (zwiększenie odstępu o 5 s).
   Odmowa, expiry i anulowanie kończą próbę; reconnect klienta nie uruchamia nowej wymiany.
4. Po sukcesie gateway ustala niezmienne GitHub user ID, login i instalacje. UI pokazuje
   **Install Canopy** albo **Manage repositories**, jeżeli repozytorium wymaga zgody administratora.
   Powrót do aplikacji odświeża katalog; instalacja nie zastępuje autoryzacji.
5. Inline **Connect GitHub** przy niedostępnym PR uruchamia ten sam przepływ i wraca do
   wybranej operacji. Nie wysyła komentarza ani wiadomości automatycznie po zalogowaniu.

Próba należy do właściciela, domu i uwierzytelnionego klienta; ma TTL z odpowiedzi GitHub,
jednego pollera i atomowe zakończenie. Restart gatewaya wznawia tylko niewygasłą próbę.
Po starcie gateway odczytuje najbliższy termin odpytania, wygaśnięcia kodu lub
dzierżawy. Nowa próba może przyspieszyć pobudkę. Po obsłużeniu ostatniej próby
gateway przestaje cyklicznie sprawdzać tabelę logowań.
Nie ma callbacku, listenera logowania, przekierowania przez statyczną stronę ani nowego deep linku.
Istniejące `connectors/sign-in.ts` i `oauth.ts` pozostają adapterami MCP PKCE.
Adapter device flow działa
w gatewayu; `features/providers/LoginPanel.svelte` jest wzorcem prezentacji kodu,
ale `apps/worker/src/providers/codex/login.ts` loguje do innej usługi na workerze i nie jest transportem GitHub.

### Rotacja i utrata dostępu

Access token wygasa po 8 h, refresh token po 6 miesiącach. Dla tokenów z device flow GitHub
pozwala odświeżać je z client ID, **bez client secret**. Gateway odnawia przy użyciu konta,
z marginesem 5 min, zamiast utrzymywać timer dla nieużywanych kont.
Rotowana para i jej terminy są zapisywane atomowo. Krótka dzierżawa konta z fencing/revision
serializuje odświeżanie między procesami; nie trzymamy połączenia SQL przez oczekiwanie na GitHub.
Po niepewnym wyniku wymiany nie krążymy ze starym refresh tokenem: konto wymaga ponownego logowania.
[Wygasanie i odświeżanie](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/refreshing-user-access-tokens).

401 dopuszcza jedną kontrolowaną próbę refresh, następnie `needs_reconnect`.
403/404 rozróżnia brak repo, instalacji, SSO lub uprawnień od wyczerpania limitu;
nie każde 403 oznacza błędny token. Bez webhooków odebranie dostępu wykrywa najbliższe użycie
lub kontrola instalacji. **Disconnect account** natychmiast blokuje nowe operacje, anuluje odczyty,
usuwa lokalne tokeny i unieważnia cache. Pełne revoke użytkownik wykonuje na GitHub w
Settings → Applications → Authorized GitHub Apps → Canopy → Revoke; usuwa to autoryzację
także na innych komputerach. Nie obiecujemy zdalnego revoke endpointem wymagającym client secret.
Usunięcie instalacji i revoke autoryzacji są odrębne. Nowe konta nie mają historii Restore tokenów.
Przy aktywnym użyciu odświeżamy katalog instalacji co 15 min, a po powrocie z Manage repositories
od razu; każde wykonanie nadal sprawdza aktualną rewizję dostępu i odpowiedź GitHub.

Konta identyfikuje `(owner, host, GitHub user ID, dom)`, nie login ani nazwa „Work”.
Ponowne logowanie do tego samego konta aktualizuje tokeny; inne konto jest osobnym rekordem.
Mapowanie `(owner, dom, repository ID) → account ID` jest zapamiętywane per repozytorium.
Otwarcie pickera przy linkowaniu zachowuje ten wybór, a przy jego braku dobiera uprawnione
konto App; kilka dopasowań udostępnia przełącznik u góry pickera (§3).
Zmiana konta nie ponawia zapisów i usuwa dane starego
kontekstu dostępu. Identyfikatory GitHub przeżywają rename/transfer repozytorium i zmianę loginu.
Nie próbujemy kolejno kont po odmowie zapisu. PAT jest wyłącznie jawnym fallbackiem wskazanym
z istniejącego, własnego konta GitHub w Connectors; bez kopiowania tokenu do nowego rekordu.
Użycie REST/GraphQL wymaga sprawdzenia jego praw i przypisania repo, niezależnie od testu MCP.
Własny endpoint MCP i jego dowolne nagłówki nie są źródłem tokenu do GitHub API.

### Połączone komputery

Moduł kont negocjuje `github_accounts_v1`. Odczyt i zmiana grantów agentów wymagają
dodatkowo `github_agent_access_v1` na bezpośrednim połączeniu z domem konta.
Grant należy do tego domu. Odczyty i zapisy PR mają własne capabilities opisane w §6.
Bezpośrednie łącze obsługuje także listę kont, logowanie kodem urządzenia, rozłączenie,
wybór PAT, katalog instalacji i repozytoriów oraz wybór konta do aktualizacji.
Konto i próba otrzymują
kwalifikowany identyfikator domu. Lista i start przed utworzeniem konta używają
kwalifikowanego znacznika `GITHUB_HOME`; znacznik służy tylko do routingu.
Próba z partnera wiąże skrót uwierzytelnionego klienta także z tożsamością partnera.
RPC kont nie przechodzą przez relay i nie trafiają do wspólnej konfiguracji.
Odczyty PR mogą przechodzić przez uprawniony relay z `github_pr_v1`;
capabilities zapisu nie są przekazywane przez pośrednika.

**Domem konta jest gateway obsługujący wątek.** Konto na A nie udziela samo dostępu B.
UI na A może przeprowadzić device flow na B przez uwierzytelnione łącze; kod urządzenia,
token i refresh pozostają na B. Alternatywnie użytkownik loguje się niezależnie na każdym domu.
Nie budujemy trasowania B → A → GitHub ani synchronizacji rotowanych tokenów.
Serwerowy gateway bez linked computers przechowuje konta swoich właścicieli lokalnie.

`api/routed.ts`, `computers/remote.ts` i negocjowane capabilities `github_pr_v1` (odczyt) oraz
`github_pr_write_v1` (pełen zapis) przenoszą wyłącznie dozwolone RPC i DTO bez sekretów.
Id kwalifikowane domem działają jak identyfikatory wątków.
Mirror wątku zawiera małe podsumowanie PR; strony szczegółów pobrane online mogą pozostać
w ograniczonym cache odczytu partnera, z domem i właścicielem w kluczu.
Po utracie B można przeczytać dostępne dane z datą aktualizacji, lecz komentarze, link/unlink,
Viewed i odświeżanie wymagają domu. Nic nie czeka w kolejce do ponownego połączenia.
Unlink komputerów usuwa projekcje i cache partnera.

To świadomie inna własność niż istniejący GitHub MCP: `config-sync/connector-records.ts`
publikuje konta konektorów i szyfruje ich poświadczenia na każdym partnerze.
Nowe `github_accounts` **nie są** rekordami `connector` ani `oauth_app` wspólnej konfiguracji.
PAT fallback zachowuje dotychczasowe zasady swojego konektora; moduł PR korzysta z lokalnej
kopii i nigdy nie dodaje kolejnego kanału kopiowania sekretów.

### Konfiguracja zarejestrowanej aplikacji i pilotaż maintenera

Stan rejestracji potwierdzony przez maintenera: **Canopy by IT SOL**, App ID `5696311`,
slug `canopy-by-it-sol`, instalacja w `itsoltech`, uprawnienia z tabel powyżej.
Webhook pozostaje nieaktywny, bez zdarzeń; Account permissions pozostają puste.

Kontrola ustawień w GitHub → Settings → Developer settings → GitHub Apps → Canopy by IT SOL:

1. Potwierdzić **Enable Device Flow** i **Expire user authorization tokens**.
   Nie zaznaczać **Request user authorization (OAuth) during installation**; używamy osobnej autoryzacji.
2. Pozostawić Callback URL i Setup URL puste oraz **Active** w sekcji Webhook wyłączone.
   Nie wybierać zdarzeń: lokalne gatewaye nie mają publicznego odbiornika.
3. Porównać Repository i Organization permissions z tabelami powyżej. Instalacja **Any account**
   pozwala użytkownikom wskazać własne organizacje i repozytoria; każda organizacja zatwierdza własną instalację.

Konfiguracja i pilotaż:

1. Oficjalna dystrybucja ma wbudowane publiczne Client ID `Iv23liqSybfDzvusCyjP` i slug
   `canopy-by-it-sol`. `CANOPY_GITHUB_APP_CLIENT_ID` i `CANOPY_GITHUB_APP_SLUG` nadpisują je
   dla forków; jawnie puste wartości dają stan braku konfiguracji. App ID nie zastępuje Client ID w OAuth.
2. Nie generować client secret ani private key: nie istnieją dla tego przepływu.
   Nie wpisywać tokenów użytkowników do konfiguracji procesu.
3. Potwierdzić dostęp do wybranego repozytorium testowego w istniejącej instalacji `itsoltech` przez stronę aplikacji.
   Druga organizacja wymaga akceptacji jej administratora; zanotować ten stan w UX instalacji.
4. Przy weryfikacji auth zalogować konto testowe device flow i sprawdzić instalacje,
   odświeżenie, Disconnect i revoke. Test opt-in uruchamia maintener z root:
   `CANOPY_LIVE=1 bun test tests/integration/github-accounts.live.test.ts`.
   Wypisuje wyłącznie URL weryfikacji i publiczny kod użytkownika, po czym czeka na jego ręczne wpisanie
   w przeglądarce, do zakończenia lub expiry (około 15 min). Wymaga lokalnego PostgreSQL testowego;
   nie pokazuje tokenów i odłącza konto testowe po odczycie katalogu. Pełne revoke wykonuje maintener na GitHub.
5. Przy każdej późniejszej zmianie permissions uzyskać zgodę instalacji przed włączeniem akcji.
   Maintener zarządza rejestracją aplikacji; właściciel gatewaya zarządza swoimi kontami.

[Rejestracja GitHub App](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/registering-a-github-app).

## 3. Klient gatewaya, cache i koszt

Ręczne link/unlink, Summary i pełne stronicowane szczegóły korzystają ze wspólnego
klienta REST/GraphQL, dzierżaw SQL i budżetu. Summary zawiera najwyżej pierwsze
100 elementów każdego źródła; `partial` wskazuje niepełny wynik, a szczegóły mają
własną paginację. Watch/polling aktualizuje widoczne PR bez pobierania całej historii.
Gateway potwierdza w bazie dostęp przy każdym odczycie, a LRU w RAM do 32 MiB
ogranicza ponowne parsowanie tej samej generacji JSON. Zapis czasu ostatniego
odczytu w trwałym cache ma rozdzielczość minuty. Odpowiedź HTTP 304 odnawia
metadane tylko dla tej samej dzierżawy, generacji i rewizji dostępu. Treść
pozostaje bez zmian. Retencję i limity opisuje §4.
Autodetekcja wyróżnia PR bieżącej gałęzi przed historią; w każdej grupie obowiązuje
data utworzenia PR, nie data linku. Web/desktop i mobile pokazują Auto/Manual
oraz Current branch/History. Unlink zachowuje trwały tombstone.

W podsumowaniu wątku web i desktop prawy przycisk myszy, Shift+F10 lub przytrzymanie
wiersza otwiera menu PR. **Open on GitHub** otwiera PR w przeglądarce. **Refresh status**
pobiera aktualny stan PR i checków. **Unlink from thread** usuwa powiązanie wybranego PR
z tym wątkiem i blokuje ponowne automatyczne powiązanie tej pary. **Link pull request**
pozwala ją przywrócić ręcznie.

W [historii pracy przy zgłoszeniu](threads.md#historia-pracy-przy-zgłoszeniu)
gateway czyta wyłącznie aktywne relacje `thread_pull_requests`. Wymaga
bieżącego przypisania repozytorium, potwierdzonego dostępu przez instalację
lub PAT i podsumowania z cache tego konta dla bieżącej rewizji dostępu.
Sprawdza też tożsamość repozytorium i PR-a. Po upływie terminu ważności
podsumowania widok oznacza wynik jako `(cached)`. Po utracie dostępu lub
braku zweryfikowanego podsumowania pomija PR. Otwarcie PR-a prowadzi do
jego szczegółów w wątku.

Lista powiązanych PR nie zależy wyłącznie od cache bieżącej rewizji dostępu: rotacja tokenu
(co 8 h) i retencja go unieważniają. Gateway zapisuje ostatnie znane podsumowanie (tytuł, stan,
checki) w `github_pull_requests`, związane z kontem, które je odczytało. Po restarcie lista
pokazuje je od razu jako `stale`, a odświeżenie idzie w tle, najwyżej raz na 5 min na PR między
procesami, a krótki follow-up po zakończeniu CI sprawdza przejście auto-merge częściej przez
warunkowe żądania metadanych. Wynik dociera do klientów przez `pull_request_revision` wątku. Sama dzierżawa odświeżenia
bez treści cache nadal oznacza `stale`; świeżość wymaga treści i niewygasłego terminu,
zapisywanych atomowo. Nieudane odświeżenie
zapisuje konkretny powód (`detail` linku) z Retry. Utrata dostępu (403/404, wymagane SSO
albo zmiana tożsamości repozytorium) w odczycie przypisanym do repozytorium unieważnia
tylko wpisy cache tego konta dla tego repozytorium (`cacheInvalidateRepository`) oraz
ostatnie znane podsumowania jego PR-ów odczytane tym kontem, i pokazuje
`No access to <repo>. Check the GitHub App installation.`. Cache innych repozytoriów
i innych kont zostaje; błąd sieci lub limit zachowują wszystko. Dopasowanie obejmuje
klucze z identyfikatorem repozytorium, jego nazwą w ścieżce REST oraz klucze szczegółów
jego PR-ów. Pamięciowy LRU podnosi przy tym epokę odmowy repozytorium: odczyt tego
repozytorium rozpoczęty przed unieważnieniem nie zapisuje wyniku i kończy się
`PermissionDenied`, a równoległe odczyty innych repozytoriów działają dalej.
Zbiorcze zapytanie GraphQL przypisuje odmowę repozytorium tylko po błędzie
w ścieżce jego aliasu, a odmowę całego żądania HTTP tylko wtedy, gdy obejmowało
jedno repozytorium.
Zapis z odświeżenia zbiorczego sprawdza, czy odpowiedź, z której pochodzą dane,
nadal jest w cache. Zapis ostatniego znanego podsumowania wymaga odpowiadającego
mu zatwierdzonego wpisu. Odczyt rozpoczęty przed unieważnieniem nie przywraca
usuniętych danych.
Cały cache konta przestaje obowiązywać tylko przy rozłączeniu konta albo zmianie
jego rewizji dostępu (rotacja lub utrata poświadczeń, zmiana katalogu instalacji),
bo klucz cache zawiera tę rewizję. Repozytorium usunięte z instalacji unieważnia
tylko własne wpisy cache i podsumowania, nie całe konto.

Test live odczytu Summary jest opt-in: z katalogu głównego uruchom
`CANOPY_LIVE=1 bun test tests/integration/github-pull-requests.live.test.ts`.
Wypisany publiczny kod device flow trzeba zatwierdzić kontem mającym dostęp do
`itsoltech/canopy` w instalacji Canopy. `CANOPY_LIVE_GITHUB_PR` wybiera numer PR (domyślnie 485).
Test tworzy lokalny wątek i link, czyta istniejący PR, a na końcu odłącza lokalne konto;
nie wykonuje zapisów do GitHub. Zwykłe testy używają wyłącznie kontrolowanego HTTP na loopback.

Moduł domeny `apps/gateway/src/github/` grupuje adapter auth, klienta, store, poller
i projekcje; nie tworzymy osobnego procesu, brokera wiadomości ani usługi poświadczeń.
GraphQL jest pierwszym wyborem dla nagłówka PR, review, timeline i zbiorczych podsumowań
checków (`statusCheckRollup`, osobne stronicowanie contexts). Stałe zapytania z variables;
klient nie przyjmuje query ani endpointu od UI/modelu. Częściowe błędy GraphQL nie wymazują
poprawnych pól; każde źródło ma stan complete/partial/unavailable i czas weryfikacji.

REST uzupełnia instalacje, wykrywanie po head ref, pliki/patch, komentarze, metadane i Actions.
GraphQL obsługuje review, Viewed i lifecycle tam, gdzie daje potrzebne warunki wykonania;
merge/update branch używają endpointów z kontrolą oczekiwanego head SHA.
Warunkowy GET z ETag/Last-Modified dotyczy tylko endpointów, które go obsługują.
Poprawnie autoryzowane 304 nie zużywa podstawowego limitu REST, ale nadal kosztuje sieć
i może podlegać limitom wtórnym. GraphQL POST nie dostaje fikcyjnego ETag.
[Warunkowe odczyty](https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api#use-conditional-requests).

Cache PostgreSQL jest współdzielony przez UI, autodetekcję i procesy tego gatewaya;
mały LRU RAM ogranicza deserializację. Klucz zawiera owner, dom, account, rewizję dostępu,
repository ID, PR, parametry strony i SHA. Nigdy nie współdzielimy prywatnej treści między
właścicielami ani kontami. Single-flight i krótka dzierżawa SQL deduplikują odczyt;
jawne odświeżenie przyjmuje każde wypełnienie cache zapisane po tym, jak zapytanie pierwszy raz
odczytało swój wiersz, więc odświeżenia z kilku klientów naraz pobierają GitHub raz.
I/O HTTP odbywa się poza transakcją. Po zmianie zapisujemy tylko zmienione projekcje i publikujemy
rewizję przez istniejący Hub/owner feed. `QueryCache` web/mobile odrzuca spóźnione odpowiedzi.

### Obrazy w treści PR

Opis PR, komentarze, review i wątki review na web/desktop oraz mobile jawnie włączają
obrazy w rendererze markdown. Wątki agentów mają osobny importer lokalnych obrazów Markdown; zewnętrzne URL
pozostają linkami ([agent-visuals.md](agent-visuals.md#markdown-i-zwykłe-ścieżki)).
HTML jest parsowany jako dane. Web/desktop używa wspólnego drzewa dozwolonych
elementów Markdown: nagłówki, akapity, formatowanie, listy, tabele, `details`/`summary`,
linki i `align`; `img` zachowuje `src`, `alt` oraz wymiary do 4096 px. Mobile nadal
obsługuje `img` i `br`, a z pozostałych tagów zachowuje tekst. Style i event handlery
nie trafiają do DOM ani widoków natywnych; web usuwa również aktywne elementy
i ich poddrzewa. Zasady pobierania obrazów PR pozostają wspólne dla klientów.

`GetPullRequestImage` sprawdza owner PR i konto wybrane dla repozytorium, a następnie
przynależność węzła GitHub do tego PR. Gateway pobiera `bodyHTML` tego węzła przez
GraphQL i rozwiązuje oryginalne źródło obrazu do bieżącego podpisanego URL. Dzięki
temu prywatne załączniki działają bez przesyłania poświadczeń ani podpisanych adresów
do przeglądarki, telefonu czy modelu. BFF `POST /api/github/image` zwraca wyłącznie
ograniczone dane rastrowe. Rozwiązanie URL ma TTL 60 s, bajty obrazu 5 min; oba
odczyty korzystają ze wspólnego cache i single-flight z rewizją konta. Przed zwrotem
gateway ponownie weryfikuje mapowanie konta.

Dozwolone źródła HTTPS to `github.com/user-attachments/assets/<id>` oraz dokładne
hosty `private-user-images.githubusercontent.com`, `user-images.githubusercontent.com`,
`raw.githubusercontent.com` i `camo.githubusercontent.com`. Każdy z maksymalnie czterech
redirectów przechodzi tę samą kontrolę; nagłówek Authorization trafia wyłącznie do
endpointu załączników na `github.com`, nigdy do storage. Limit wynosi 2 MiB po
dekodowaniu transportu i 15 s na pobranie. Gateway sprawdza MIME oraz sygnaturę PNG,
JPEG, GIF lub WebP; SVG jest odrzucane. Niedozwolone i uszkodzone źródło zostaje
tekstem alternatywnym lub linkiem. Małe obrazy z wymiarami do 64 px mieszczą się
w linii; większe zachowują stałą ramkę (proporcje z wymiarów albo 16:9), dopasowanie
contain i szerokość najwyżej kontenera. Web pobiera większe obrazy dopiero blisko
viewportu, mobile przy montowaniu widocznego okna listy.

### Automatyczne konto repozytorium

Wspólny resolver gatewaya wybiera konto według dostępu do repozytorium dla wzmianek `#`, linkowania,
Create PR, panelu PR, wykrywania gałęzi i odczytów wydań. Indeks owner + nazwa repo → konta
i instalacje powstaje z katalogu GitHub App, także dla instalacji organizacji. Jedno
dopasowanie działa bez kontrolki konta. Kilka zachowuje ostatni wybór dla repo, a bez niego
wybiera konto typu User przed Bot/App, potem według loginu i ID. Gateway zapamiętuje wybór;
klient pokazuje mały, opcjonalny przełącznik tylko przy kilku kontach z dostępem.
Brak dostępu pokazuje repozytorium i **Manage access** albo **Connect GitHub** wewnątrz
pickera/formularza. Nie wymaga wcześniejszego ręcznego mapowania konta.

Katalog jest ważny 15 minut. Istniejący poller co minutę odświeża wygasłe katalogi,
a ręczne odświeżenie instalacji wymusza ponowny odczyt. Połączenie/odłączenie konta również
aktualizuje indeks. Atomowa wymiana katalogu porównuje fingerprint instalacji, repo,
zawieszenia i uprawnień: zmiana podnosi rewizję dostępu, usuwa prywatny cache konta
i odświeża projekcje. Niezmieniony katalog zachowuje rewizję i ETagi. Odczyt z ciepłego
indeksu nie odpytuje GitHub. Zapamiętanie lokalnej preferencji nie wykonuje mutacji GitHub.
PAT pozostaje wyłącznie jawnym wyborem; resolver nie przeszukuje tokenów Connectors.
Odczyty wydań używają tylko świeżego indeksu i ważnego tokenu, bez czekania na odświeżenie.

Listy modułów (Pull requests, Issues) rozwiązują konto bez blokowania
(`resolveNonblocking`). Konto z katalogiem zweryfikowanym w ciągu 15 minut albo PAT
działa od razu. Dla konta z wygasłym katalogiem `refreshIfDue` uruchamia odświeżenie
w tle, deduplikowane z innymi odczytami i z przerwą po nieudanej próbie. Do czasu
odświeżenia źródło tego konta ma diagnozę `catalogue_refreshing` (albo
`catalogue_unverified` z Retry, gdy odświeżenie czeka na koniec przerwy), a repozytoria
zweryfikowanych kont czytają się bez czekania na pełną synchronizację katalogu.
Wygasły dowód instalacji nie autoryzuje odczytu z cache.

### Picker repozytorium przy linkowaniu

`ListRepositoryPullRequests` rozwiązuje repozytorium z `git_origin` workspace’u należącego
do wątku. Weryfikuje właściciela przed odczytem konta/cache i ponownie sprawdza rewizję
dostępu przed odpowiedzią. Klient nie podaje konta, instalacji ani endpointu GitHub.
Konto rozwiązuje wspólny resolver opisany powyżej. Kilka dopasowań pokazuje kompaktowy
przełącznik konta u góry. Token użytkownika GitHub App zostaje w gatewayu.

**Retry** i powrót z **Manage access** do otwartego selektora zlecają odświeżenie
katalogu instalacji i repozytoriów połączonych kont GitHub App na pierwszej
stronie, także przed upływem 15 minut. Gateway zachowuje limity i przerwy po
błędach, a dostęp rozstrzyga według katalogu zwróconego przez GitHub. Zwykłe
otwarcie, wyszukiwanie i doczytywanie stron korzystają z odczytu z cache.

Picker pokazuje domyślnie otwarte PR według ostatniej aktualizacji: najpierw pasujące
head refs (również z forków), potem PR wybranego użytkownika, następnie pozostałe.
Pierwsze dwie grupy mają stałe zapytania GraphQL, pozostałe używają REST `pulls` z ETagiem.
Wspólny cache ma TTL 30 s, obsługuje 304 i single-flight. Strony źródłowe i odpowiedzi
mają najwyżej 30 elementów; jedno RPC czyta najwyżej 3 strony. Podpisany kursor wiąże
owner/wątek/konto/rewizje/repo/gałąź/filtry i pozycję wewnątrz strony, wygasa po 15 min.
Wyszukiwanie po numerze, tytule, gałęziach i autorze filtruje te same cache’owane strony,
bez osobnego żądania GitHub przy każdej zmianie tekstu. Rzadkie dopasowania mogą wymagać
doczytania kolejnych stron przez **Load more**; nie uruchamiamy nieograniczonego skanu.

Web/desktop używa `Popover` i `Combobox`, mobile wspólnego arkusza i wirtualnej listy.
Otwarcie od razu pokazuje skeleton, bez odczytu GitHub przy otwieraniu całego wątku.
**Open / All** obejmuje także closed/merged; wybór linkuje istniejącą akcją i pozostawia
picker otwarty do kolejnego linku. Nagłówek mieści repozytorium, opcjonalne konto i filtr
w jednej linii. Wiersz ma najwyżej dwie linie: stan, numer i tytuł oraz gałęzie, autora
i krótki wiek. Aktualną gałąź, własny PR i powiązanie oznaczają ikony z dostępnymi etykietami;
miejsce na statusy jest stałe, a powiązane wiersze są wyłączone. Lista przewija się wewnątrz panelu.
Pole **Search or paste a link** przyjmuje numer PR lub URL, także innego repozytorium.
Pierwszy wynik **Link #123** albo **Link {url}** linkuje bez osobnego przycisku URL.
Nieudane linkowanie URL udostępnia dotychczasowy formularz kontroli dostępu.
Brak GitHub remote zachowuje wyszukiwanie z wklejeniem URL; brak konta, instalacji i limit API
mają odrębne stany, akcję połączenia/zarządzania repo lub czas resetu. Nie dodajemy natywnych
zależności, uprawnień ani konfiguracji mobile.
Panel wątku nie pokazuje podpowiedzi o wyborze konta ani ręcznym dopasowaniu gałęzi:
pusty stan to **No pull requests yet** i akcje linkowania/tworzenia. Brak konta lub dostępu
jest wyjaśniany dopiero w pickerze, wraz z właściwą akcją.

### Lista pull requestów projektów

Gateway odczytuje repozytoria GitHub zapisane jako origin aktywnych
workspace’ów właściciela. Gdy kilka projektów używa tego samego katalogu
na tym samym workerze, przy okresowej aktualizacji origin wystarcza jedno
polecenie `readWorkspaceOrigin` dla tego katalogu. Gateway zapisuje wykrytą
zmianę osobno w każdym workspace. Workspace z odłączonym workerem nadal uczestniczy w
liście. Archiwizacja projektu, workspace’u lub workera oraz cofnięcie workera
wyłączają ten workspace. Kilka workspace’ów tego samego repozytorium
współdzieli odczyt. GitHub App korzysta z uprawnień instalacji, a PAT wymaga
wybranego konta repozytorium. Konektor MCP GitHub może uzupełnić wyniki w
repozytoriach projektów, dla których ma grant. Wspólny PR używa danych
natywnych, gdy źródło natywne go zwróciło.

Gateway pobiera stan CI, decyzję review, assignees (do 10), żądanych reviewerów
(do 10 użytkowników lub zespołów) i relacje zalogowanego użytkownika razem
z natywną stroną PR-ów. Natywne repozytoria tego samego konta i stanu trafiają
do jednego zapytania GraphQL po cztery aliasy (`module-repository-batch.ts`).
Każde repozytorium ma własny klucz cache (30 s), własną dzierżawę wypełnienia
i własny wynik: błąd w ścieżce jednego aliasu nie unieważnia pozostałych, zbyt
duża odpowiedź dzieli partię na połowy, a limit, błąd sieci lub przekroczony
termin kończy kolejne partie tym samym powodem. Wszystkie pierwsze strony
są czytane przed kontynuacjami. Gdy GraphQL zwróci dla jednego repozytorium
nieczytelną pierwszą stronę, odczyt REST pokazuje wyniki częściowe bez tych
szczegółów. Odczyt obejmuje maksymalnie 24 źródła. Dla wybranego stanu gateway
czyta do 60 PR-ów z GraphQL (dwie strony po 30), do 30 z REST lub do 50
z wyszukiwania MCP. Gdy druga strona nie zdąży albo zawiedzie, źródło zachowuje
wiersze pierwszej strony ze stanem `partial` i diagnozą przyczyny.
GitHub REST łączy scalone i zamknięte PR-y oraz otwarte PR-y i wersje robocze.
GraphQL łączy otwarte PR-y i wersje robocze. Gateway rozróżnia te stany po
odczycie strony. Migawka zawiera do 1500 wierszy; nadmiar daje diagnozę `row_limit`.
Przy PR-ze gateway podaje do dziesięciu ostatnio widzianych aktywnych powiązań i łączną liczbę aktywnych powiązań. Rozwiązanie pozycji natywnej
sprawdza tożsamość zdalnego PR-u i zwraca UUID lokalnego rekordu. Pozycja z
MCP zwraca zweryfikowany adres GitHuba. Oba odczyty działają po wstrzymaniu
modułu Threads.

Kontrakt w wersji 2 (`list_contract_version = 2`) filtruje po stronie gatewaya:

- `involvement`: `authored`, `assigned`, `review_requested` albo `any_mine`
  (dowolna z tych relacji). Relacja pochodzi z loginu zalogowanego użytkownika
  konta źródła (`viewer_relations` wiersza).
- `review_status` (`approved`, `changes_requested`, `review_required`, `none`,
  `unknown`) i `checks_status` (`success`, `failure`, `error`, `pending`,
  `expected`, `none`, `unknown`).
- `linked_only`: tylko PR-y z aktywnym powiązaniem z niezarchiwizowanym
  wątkiem. Gateway bierze numery z bazy powiązań (do 240) i czyta je wprost
  przez GraphQL (do 10 numerów na alias repozytorium), więc obejmuje także starsze PR-y spoza
  pierwszych stron. Źródło MCP zgłasza wtedy `filter_unsupported`.
- `repository`: jedno repozytorium `owner/name` z bieżącego zakresu.
  `available_repositories` w odpowiedzi podaje autoryzowane repozytoria
  przed zastosowaniem tego filtra.
- `refresh` lub `refresh_source_ids`: wymuszone odświeżenie wszystkich albo
  wskazanych źródeł; oba wykluczają `cursor`.

Każde źródło podaje `supported_filters` i `viewer_login`. Filtr, którego źródło
nie potrafi zastosować, daje diagnozę `filter_unsupported` (albo `viewer_unknown`
bez loginu), a pole, którego GitHub nie zwrócił (`unknown_fields` wiersza),
diagnozę `metadata_unavailable`. Źródło jest wtedy `partial`, a nie pustym wynikiem.

Każde źródło ma w pamięci gatewaya kolekcję stale-while-revalidate, kluczowaną
właścicielem, kontem, zakresem, źródłem i stanem oraz związaną z rewizją dostępu.
Wpis jest świeży przez 30 s i nadaje się do pokazania przez 5 min. Nieświeży wpis
wraca od razu z `stale` i `refreshing`, a jedno odświeżenie na zakres działa
w tle (do 8 s na partię). Bez cache żądanie czeka najwyżej 1 s; potem zwraca
pierwszą stronę, jeśli już jest, albo stan `refreshing`. Przejściowy błąd
(limit, termin, sieć, zajęty planer) zachowuje poprzednie dane z diagnozą i
blokuje ponowną próbę co najmniej na 5 s lub do `retry_at`. Utrata dostępu
usuwa wpis tego zakresu.

Po utracie wpisu w pamięci gateway odtwarza natywne strony GraphQL z
`github_pr_cache`. Odczyt zbiorczy korzysta z kluczy używanych przy zapisie,
zachowuje czas weryfikacji i obejmuje strony sprzed najwyżej 24 godzin.
Wymaga bieżącej rewizji połączonego konta właściciela, aktualnego dostępu
do repozytorium i ważnego katalogu GitHub App lub powiązania PAT. Po zmianie
dostępu poprzednie dane nie wracają. Gdy w tle trwa zapis kolejnych stron,
gateway zachowuje dla list Issues i Pull requests ostatni pełny wynik, o ile
dostęp pozostaje ważny. Przy braku strony kontynuacji PR w zapisanych danych
gateway uruchamia zwykły odczyt. [Zasady dla Issues](connectors.md#filtry-i-odświeżanie-listy-zgłoszeń)

Odświeżenia starszych danych mają priorytet `background`. Planer wstrzymuje
tło poniżej 20% pozostałego budżetu, sprawdza też lokalny limit godzinowy
i termin ponowienia podany przez GitHub. Klienci czekający na ten sam odczyt
współdzielą pracę gatewaya. [Odświeżanie w widoku](ui-api.md#wspólny-układ-list-pull-requests-i-issues)

Status źródła (`ModuleSourceState`) zawiera do ośmiu ustrukturyzowanych
diagnoz `ModuleSourceDiagnostic` uporządkowanych według pilności, z
`multiple_failures` przy nadmiarze. Diagnoza ma `reason`, stały `detail`,
`action` (np. `retry`, `install_app`, `manage_installation`, `authorize_sso`,
`select_account`, `remove_filter`, `narrow_scope`), `action_url` tylko dla
kanonicznych adresów `github.com` instalacji lub repozytorium, `subject`,
`unit`, liczniki `affected_count`/`omitted_count`, `retry_at` i nazwy filtrów.
Treść błędów i nagłówki dostawcy nigdy do niej nie trafiają.

Kursor domu wyznacza niezmienny porządek według ostatniej aktualizacji i
klucza repozytorium z numerem PR-u. Po zmianie członkostwa workspace’ów,
powiązania konta, rewizji dostępu lub grantu strona wymaga nowej generacji.
Wznowienie bieżącej generacji nie odpytuje ponownie GitHuba.

Rotacja tokenu natywnego konta zmienia jego rewizję. Kursor poprzedniej
generacji i rozwiązanie pozycji z nieaktualnym `sourceId` kończą się wtedy
HTTP 409 w BFF. Klient czyta wtedy jeden raz pierwszą stronę od nowa, także
po 409 przy kolejnej stronie. Drugi 409 z rzędu pokazuje błąd listy bez
trzeciego żądania. Zmiana filtrów od razu unieważnia kursor, również w czasie
oczekiwania na koniec pisania. Rozwiązanie pozycji po 409 odświeża listę bez
otwierania PR-u.

### Limity i ponowienia

REST użytkownika ma typowo **5000 żądań/h**, współdzielone z jego PAT i innymi aplikacjami.
GraphQL ma osobny podstawowy budżet **5000 punktów/h**, również współdzielony dla użytkownika;
jedno zapytanie nie musi kosztować jednego punktu. Nie zakładamy podwyższonych limitów Enterprise.
Odczytujemy `x-ratelimit-*`, resource, `retry-after` oraz GraphQL `rateLimit { cost remaining resetAt }`.
Konta tego samego GitHub user ID korzystają ze wspólnego lokalnego licznika; inne gatewaye
nie znają wzajemnego zużycia, więc nagłówki GitHub są nadrzędne.
[REST](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api),
[GraphQL](https://docs.github.com/en/graphql/overview/rate-limits-and-query-limits-for-the-graphql-api).

Jedna kolejka na użytkownika GitHub, maksymalnie jeden request w toku; globalnie dwa.
Fizyczne limity wymuszają sloty SQL (`github_api_slots`), także między procesami.
Planer w procesie (`GitHubAdmission`, `api-admission.ts`) wybiera w kolejce
użytkownika najpierw `mutation`, potem `interactive`, `listFirstPage`, a na końcu
`continuation` i `background` w kolejności zgłoszeń. Po ośmiu kolejnych przydziałach
pierwszoplanowych oczekujące tło dostaje slot, żeby nie głodować. Kolejki
użytkowników są obsługiwane rotacyjnie. Ponad 64 oczekujących na użytkownika
albo 256 w procesie daje od razu `GitHubBusy` (diagnoza `capacity_busy`).
Pobranie i odświeżenie tokenu oraz kontrola dostępu wywołującego odbywają się
przed zajęciem slotu, a oczekiwanie przed ponowieniem po zwolnieniu slotu,
więc wolny token ani backoff nie blokują innych użytkowników. Pod dzierżawą
zostaje tylko kontrola rewizji konta, budżetu i samo żądanie HTTP.
Interakcje mają pierwszeństwo przed pollingiem. Zapis jest serializowany z odstępem co najmniej 1 s.
Przy remaining < 20% wstrzymujemy tło i kontynuacje list, < 5% także zwykłe odświeżanie; UI podaje termin resetu.
429/limitowe 403 respektuje retry-after/reset, a limit wtórny bez nagłówka zaczyna od 60 s,
z wykładniczym backoffem i jitterem, do 15 min. Odpowiedź GraphQL HTTP 200 z błędem
`RATE_LIMITED` jest traktowana jak limit: termin bierze z `rateLimit.resetAt` lub
nagłówków (co najmniej `retry-after`, domyślnie 60 s). Zbiorczy odczyt wielu repozytoriów
zachowuje wtedy aliasy, które GitHub zdążył zwrócić. Dla odczytu po błędzie sieci/5xx najwyżej
dwa ponowienia (2 s, 8 s); potem stary snapshot i Retry. Nie ponawiamy automatycznie mutacji.
`client_request_id` i zapisany fingerprint/wynik wzorujemy na `connectors/runtime.ts`.
Każdy zapis, również Viewed, ma trwały receipt: prepared → in_flight → succeeded/failed/uncertain,
a operacja asynchroniczna także accepted do potwierdzenia wyniku. Request ID wiąże owner,
klienta, konto, akcję, docelowe ID, parametry i oczekiwane SHA/rewizje; inny fingerprint jest błędem.
Intent zapisujemy przed HTTP. Powtórzenie tego ID odczytuje receipt, nie wykonuje drugiego POST.
Timeout lub restart po wysłaniu oznacza **Couldn't confirm. Check on GitHub**.
Read-only reconcile porównuje GitHub ID/status i stan docelowy; sama równa treść nie dowodzi
wykonania konkretnego żądania. Gdy brak dowodu, użytkownik rozstrzyga po odświeżeniu.
`clientMutationId` GraphQL nie jest gwarancją idempotencji GitHub. Nie ma replay przy reconnect,
refresh tokenu ani zmianie konta. Szkice i niepewne wyniki komentarzy pozostają w pamięci
klienta (do 100 edytorów, izolacja account/PR/target), także po zmianie zakładki i odświeżeniu
Timeline. Zamknięcie procesu usuwa lokalny szkic; trwały receipt pozostaje w gatewayu.
Po sprawdzeniu źródła użytkownik może jawnie rozpocząć pusty komentarz/odpowiedź
albo ponownie otworzyć edycję; ta akcja nie wysyła poprzedniego szkicu.
Receipt jest związany także z uwierzytelnionym urządzeniem lub przeglądarką;
linked-home kwalifikuje potwierdzenie i odsyła odczyt receiptu do domu PR.
Potwierdzenie usunięcia wygasa po 60 s. Nierozstrzygnięty intent po wygaśnięciu
dzierżawy staje się uncertain, także po restarcie; nie uruchamia drugiego HTTP.
Odczyt Viewed po odświeżeniu rozstrzyga bieżący checkbox, lecz nie przypisuje sukcesu
konkretnej niepotwierdzonej operacji. Identyczna treść komentarza również tego nie dowodzi.
Migracja `0117_github_mutations.sql` dodaje receipty oraz wspólne tempo zapisów.
Migracja `0118_github_reviews.sql` rozszerza ten sam receipt i audyt o parametry
kotwicy, werdyktu oraz rewizji review; nie zapisuje treści komentarza w audycie.

### Polling bez webhooków

Obserwator UI oznacza widoczny ekran, nie samo otwarte połączenie. Web używa widoczności strony,
mobile AppState i fokusu ekranu; krótka odnawiana dzierżawa widoku wygasa po 90 s.
Automatyczne powiadomienia i aktywny `watch_pr_checks` podtrzymują tego samego producenta bez widocznego ekranu.
Warunkowy odczyt metadanych wykrywa również zmianę stanu scalenia przy tym samym SHA.
Gdy GitHub potwierdzi konflikt z gałęzią bazową, gateway powiadamia agenta niezależnie od liczby checków.
Jawny watch wtedy się kończy. Automatyczne powiadomienia śledzą PR po rozwiązaniu konfliktu.
Wiele kart/urządzeń i watchy agenta współdzieli najszybszy potrzebny harmonogram.

Po zerwaniu strumienia aktualizacji panel w webie i Desktopie ponownie odczytuje
podsumowanie PR-a w tle. Jeśli kolejne połączenia zrywają się przed upływem 10 s
od sygnału `ready`, odstęp między próbami rośnie do maksymalnie 30 s. Panel
pomija nieznane pola aktualizacji, tak jak przy odczycie podsumowania przez HTTP.
Ręczne odświeżenie nadal pokazuje postęp i blokuje powtórzenie akcji.

Co 5 s gateway sprawdza zamknięcie wątku, odpięcie PR-a i termin obserwacji.
Między odczytami GitHuba i zaplanowanymi ocenami CI porównuje zbiorczo wersje
podsumowań, kont i przypisań repozytoriów dla właściciela. Zmiana w bazie,
brak wpisu lub utrata aktualności katalogu wymagają ponownego sprawdzenia
dostępu. Zgodność wersji pozwala jedynie pominąć pracę. Wysyłka zaległych
powiadomień i potwierdzanie końcowych wyników CI mają własne terminy.

| Widoczność | Harmonogram startowy | Zakres |
| --- | --- | --- |
| Otwarty PR, zakończone checki | Metadata PR na każdym ticku co 60 s oraz jedna rotacyjna strona check-runs/legacy statuses | Edycje komentarzy wykrywane po około 60–66 s; najwyżej 10 warunkowych żądań w 5 min po inicjalizacji |
| Otwarty PR, trwające checki | Zasoby checków z pending/in progress co 15 s; metadata i jedna pozostała strona CI co 60 s | Bez okresowego GraphQL, timeline ani diffów |
| Widoczny panel wątku | Ten sam współdzielony harmonogram warunkowy | Bez osobnego pollera nagłówków |
| Aktywny `watch_pr_checks` | Ten sam współdzielony harmonogram warunkowy | Działa także bez panelu; kończy się m.in. po wykryciu konfliktu, zamknięciu/merge PR, upływie terminu lub anulowaniu |
| Automatyczne powiadomienia podlinkowanego PR | Ten sam współdzielony harmonogram warunkowy | Jeden komunikat o trwającym konflikcie i zwięzłe podsumowanie po ustabilizowaniu końcowego wyniku CI |
| Zakończenie CI z aktywnym auto-merge | Natychmiastowy probe metadanych, potem co około 10 s przez najwyżej 2 min | Tylko warunkowe REST metadata; pełne podsumowanie i publikacja do overview po wykryciu zmiany |
| Closed/merged, także widoczny | Brak okresowego pollingu | Ręczny Refresh, własna mutacja lub odczyt listy z wygasłym podsumowaniem nadal oczekujących checków |
| Aktywny wątek w tle, bez watcha CI | Bez okresowego odświeżania danych PR | Rozpoznanie po zmianie checkoutu/pushu pozostaje osobnym zdarzeniem |
| Brak obserwatorów i aktywności albo archiwum | Brak okresowego pollingu | Wznowienie po otwarciu, zmianie gałęzi/pushu lub ręcznym Refresh |

Wymagane przez endpoint `x-poll-interval` jest dolną granicą. Terminy watcha mają jitter +0–10%,
aby nie wyprzedzać TTL cache. Widoczny panel, obserwacja CI lub automatyczna archiwizacja
podtrzymują okresowe odświeżanie PR.
Po pomyślnym zakończeniu `watch_pr_checks` istniejący producent utrzymuje przez najwyżej 2 min
krótki follow-up metadanych, ponieważ GitHub może wykonać auto-merge chwilę po zakończeniu checków.
Probe używa ETag i kończy się natychmiast po wykryciu `merged`/`closed` albo po upływie tego okna;
nie tworzy osobnego pollera ani nie pobiera stron checków, timeline lub diffów.
Metadata, check-runs i legacy statuses mają rzeczywiste ETagi REST; odpowiedź 304 zachowuje
projekcję. Pierwsze otwarcie może zainicjować walidatory odpowiedziami 200. GraphQL POST
nie udaje żądania warunkowego: pełne podsumowanie pobieramy dopiero po zmianie
`updated_at`, head/base SHA lub stanu, a stronę checków po zmianie sygnału checków.
Timeline i reviews unieważniamy po zmianie metadata, pliki/commity dopiero po zmianie SHA
lub ręcznym odświeżeniu. Bez zmiany nie pobieramy tych stron w tle.

Przy odczycie podsumowania jednego PR gateway wybiera wątki po właścicielu i aktywnych
powiązaniach z tym PR. Uzgadnia ich liczniki i najnowsze podsumowania z bazą. Przy
trafieniu w cache zgodne powiązania nie wymagają blokady wątku ani publikacji.
Lista PR uzgadnia najnowsze podsumowanie wątku z cache, również gdy zapisany w nim
PR jest już zamknięty lub scalony. Odświeżenie listy w tle, pojedyncze i grupowe,
publikuje zmienione projekcje wątków przez overview. Sam odczyt przez `load`
zachowuje rewizję powiązań.
Gdy zmieni się podsumowanie starszego
PR, rewizja listy rośnie również we wątku, którego pasek boczny pokazuje nowszy PR.
Sama zmiana czasu weryfikacji starszego PR nie zwiększa tej rewizji. Gateway ponownie
odczytuje powiązania po uzyskaniu blokady każdego zmienianego wątku, dzięki czemu
równoczesne odpięcie PR pozostaje widoczne po odświeżeniu.
Po zmianie katalogu konta gateway sprawdza tylko wątki z PR-ami repozytoriów
przypisanych do tego konta. Dla zmiany wyboru konta w repozytorium i błędu
odczytu pojedynczego PR zakres ogranicza się odpowiednio do repozytorium i PR.
Gateway pomija usunięte wątki nawet wtedy, gdy po wyczyszczeniu treści pozostały
powiązania. Dostępne wątki w archiwum nadal otrzymują zmiany.

Gateway sprawdza do 16 wątków na stronę i oddaje sterowanie pętli zdarzeń między
partiami. Publikuje zmienione nagłówki, w tym rewizje podniesione już w transakcji
wyboru lub odłączenia konta, nawet gdy podsumowanie PR wygląda tak samo.
Unieważnienie prywatnych danych repozytorium pozostaje atomowe. Powiadomienia
po zatwierdzeniu tej transakcji także trafiają do odbiorców partiami.

Metadata nie bierze udziału w rotacji stron CI: każda wolna iteracja pyta o `updated_at`,
które GitHub zmienia także po edycji komentarza. Bez zmian dodatkowy probe kończy się
304 i nie zużywa podstawowego limitu REST; nadal obowiązują budżety, backoff,
`x-poll-interval`, jitter i wspólny single-flight. Dla jednego PR to najwyżej około
60 prób metadata/h oraz 60 rotacyjnych prób CI/h przy zakończonych checkach.
Termin wolnego ticku uwzględnia wygaśnięcie cache metadata po odpowiedzi, żeby czas
żądania nie powodował pominięcia kolejnej walidacji. Dłuższy interwał serwera nadal ma pierwszeństwo.
Nie powstaje nowy poller. Po zmianie metadata klient odświeża timeline/reviews z
`refresh=true`: gateway pomija nawet niewygasły cache strony i pobiera bieżące `body`
przez GraphQL. Sam upływ ticku bez zmiany nie odczytuje timeline.
Sweep utrzymaniowy i odnawiane streamy dzielą terminy oraz single-flight. Przez 5 min
po zamknięciu zachowujemy harmonogram bez wykonywania pracy; odnowienie dzierżawy
nie uruchamia ponownie odczytów. Ostatni ukryty obserwator anuluje trwający probe.
Strony discovery są doczytywane przy pierwszym wykryciu lub na żądanie, nie w każdym ticku.
Po mutacji unieważniamy tylko odpowiedni PR/review/run i doczytujemy wynik;
nie odświeżamy całego repo. Zmiana head SHA unieważnia checki i pliki, także cache Viewed;
stan Viewed odczytujemy ponownie z GitHub, nie resetujemy samodzielnie wszystkich plików.

Offline zachowujemy ostatni dozwolony snapshot, etykietę **Updated …** i przyczynę z Retry.
Nie przedstawiamy starego wyniku CI jako wyniku nowego SHA. Brak strony w cache daje
**Connect to load this page**. Przy potwierdzonej utracie uprawnień usuwamy treść cache
danego konta/repo i projekcje partnera online; partner offline może nadal mieć wcześniejszą,
oznaczoną jako nieaktualna kopię, jak istniejące lustra wątków. Nie obiecujemy zdalnego wymazania offline.

### Budżet wydajności

Koszt pollingu wynika z harmonogramu powyżej: przy aktywnym CI jedna aktywna
strona checków może wymagać do 240 prób REST/h, metadata około 60/h, a rotacyjne
strony pozostałych źródeł mają wspólny wolny tick. Liczba stron, jobs, zmiany SHA
oraz ręczne odświeżenia zwiększają koszt. Bez zmian nie ma okresowych odczytów
GraphQL Timeline/diffów; aktywny `watch_pr_checks` jest osobnym obserwatorem i może
utrzymywać polling także po zamknięciu panelu. Kilku obserwatorów tego samego PR
współdzieli producenta, ETagi i budżety.

Lokalny miękki limit Canopy to 1500 punktów GraphQL i 1000 requestów REST/h/użytkownika.
To budżet Canopy, nie limit GitHub. Poller respektuje zmierzone zużycie i backoff.
Przykład oszacowania transferu: 360 odpowiedzi po 64 KiB to około 23 MiB/h;
przy założeniu 1–5 ms CPU na walidację/projekcję daje to 0,36–1,8 s CPU/h.
To **szacunki bez pomiaru**, nie wynik benchmarku ani stała liczba żądań pollera.
Strony historii, diffy, jobs i logi rozliczamy osobno.
Limity: 2 MiB na odpowiedź upstream/stronę, 32 MiB LRU RAM na gateway, 128 KiB nagłówka PR,
256 KiB patcha na plik. Parser i renderer nigdy nie otrzymują całego PR w jednym przebiegu.
Widoczny Summary może wykonać po jednym odczycie stron jobs dla każdego powiązanego workflowu
co 15 s podczas aktywnego run; rozwinięcie checka używa tego samego zweryfikowanego zakresu
run/attempt/SHA. Logi wyłącznie na żądanie, bez tailingu w tle:
jedno pobranie joba ≤ 8 MiB i strony Canopy ≤ 64 KiB/1000 linii (§6), bez archiwum całego run.
Przy założeniu 5–20 ms CPU/MiB dekodowanie limitu kosztuje 40–160 ms na żądanie, porcjami
poza ścieżką ACK; pomiar musi potwierdzić brak blokowania event loop. Wspólne limity i priorytety
obejmują logi oraz mutacje; przeciążenie blokuje prefetch, nie dispatch tur.

Cel nowych odczytów z ciepłego cache: p95 ≤ 50 ms w gatewayu; pierwszy obraz danych
w kliencie ≤ 150 ms bez czasu sieci do GitHub. Osobno mierzymy cold fetch i deklarujemy stale.
W istniejących operacjach dopuszczamy **zero dodatkowych wywołań HTTP i procesów git**.
Do overview trafia tylko najnowszy PR + count + rewizja, nie lista ani treść PR.
Skanowanie wyników narzędzi i polling działają poza transakcją ingestu/ACK i poza blokadą wątku.
Przy presji SQL/event loop najpierw ograniczamy polling i prefetch.

Weryfikacja zmian integracji wymaga porównania baseline/kandydat przy takim samym obciążeniu
GetOverview/GetThread, dispatch tury, ingest/ACK i renderowania web/mobile, także z niedostępnym
GitHub i partnerem. Powtarzalny wzrost p95 ponad niepewność pomiaru blokuje wydanie.
Korzystamy z metod `docs/database-performance.md` i `docs/client-performance.md`.

## 4. Dane i retencja

Poniższe tabele istnieją w schemacie. Dane kont, powiązań i prywatnego cache
mają `owner_user_id`; klucze obce i unikalności zachowują zakres właściciela.
Sam UUID, GitHub node ID, repo ID lub URL nigdy nie jest uprawnieniem do odczytu.

| Tabela/relacja | Klucz i dane |
| --- | --- |
| `connector_accounts` typu `github_repository` | Lokalna para konto GitHub + liczbowe ID repozytorium, zakres zapisu, rewizja. Poświadczenia przechowuje konto GitHub. Istniejące tabele grantów wskazują wybrane projekty i boty. |
| `github_accounts` | UUID, owner, host, GitHub user ID/login, nazwa, dom, auth kind, status, access revision; zaszyfrowana para tokenów albo FK do własnego PAT connectora, nigdy oba |
| `github_installations`, `github_installation_repositories` | Owner + account + installation ID; właściciel instalacji, permissions, selected/all, suspended, repo ID i kanoniczna nazwa, czas weryfikacji. Wiersze instalacji powtarzają się per autoryzowany użytkownik |
| `github_repository_accounts` | Owner + repo ID → zapamiętane konto i rewizja; automatyczny wybór według indeksu instalacji, opcjonalna zmiana przy kilku dopasowaniach |
| `github_pull_requests`, `thread_pull_requests` | Kanoniczny PR: owner + host + repository ID + number/node ID. Relacja many-to-many: owner + thread + PR, `source=auto/manual`, evidence=branch/tool_output/product_create/agent_tool, branch/repo/SHA w chwili powiązania, created/last_seen, `unlinked_at` |
| `github_pr_cache` | Cache izolowany account/access revision; nagłówek, ETag, SHA, fetched/verified, completeness, strony timeline/review/files i podsumowania CI. `viewerViewedState` jest polem cache strony GraphQL plików, nie osobną tabelą stanu Canopy |
| `github_mutation_receipts` | Owner/dom/account + request ID, akcja, fingerprint, oczekiwane SHA/rewizje, potwierdzenie użytkownika, stan, upstream ID/wynik i czasy. Dotyczy wszystkich mutacji; bez tokenów i surowego body |

`unlinked_at` jest tombstone'em, a nie DELETE: blokuje ponowne auto-link dla pary wątek–PR
niezależnie od nowej gałęzi i źródła wykrycia. Ręczne Link świadomie go usuwa, po ponownej
weryfikacji repo. Transakcja auto-link sprawdza tombstone ponownie pod blokadą.
Oddzielna historia kontekstu checkoutu zapisuje zmiany repo/head ref/pełnego SHA i czas;
operacje GitHub zachowują bieżące przypisanie wątku do checkoutu.

Tokeny szyfrujemy istniejącymi `encryptSecret/decryptSecret` (`@canopy/db/secrets`), z key ID
i kontrolą owner przed odszyfrowaniem, według `connectors/sealing.ts`. Nie wchodzą do cache DTO.
Tabela `github_device_auth` przechowuje zaszyfrowany device code, owner/client binding, TTL i stan.
Pending review i komentarze są zasobami GitHub per użytkownik; ich cache jest dodatkowo
izolowany kontem. Nieudostępnione szkice edytorów pozostają szkicami klienta, nie projekcją
lustra ani źródłem automatycznego wysłania. Nie tworzymy lokalnej tabeli Viewed.
Stan pollera ma termin, dzierżawę i rewizję; jeden producent na klucz również po restarcie.

Retencja cache: nieużywane nagłówki 30 dni, strony timeline/checków 7 dni, patche 24 h,
logi najwyżej 1 h i 16 MiB na owner/dom w ramach wspólnego limitu;
limit 100 MiB treści na owner/dom z LRU według ostatniego odczytu. Nie jest to archiwum GitHub.
Powiązany PR zachowuje małą tożsamość po wygaśnięciu treści. Cache Viewed wygasa ze stroną;
źródłem prawdy pozostaje GitHub. Próby auth usuwamy najpóźniej 24 h po TTL, sekret od razu po
zakończeniu. Receipty zostają do usunięcia właściciela/konta, tombstone'y do usunięcia wątku/właściciela,
aby restart i retencja nie powielały zapisów ani nie przywracały odpiętych PR.

Sprzątanie rozszerza `apps/gateway/src/maintenance/{job,prune}.ts`: małe partie, istniejące
timeouty i brak I/O sieciowego w transakcji; nie nowy pełnotabelowy skan.
Unpair czyści cache klienta i partnera. Disconnect/revoke czyści sekrety i dane dostępu;
usunięcie konta nie kasuje tożsamości powiązań ani ich tombstone'ów.
Schemat kont i PR wprowadzają migracje `0113–0119`; indeks dostępu repozytoriów
uzupełnia `0127_github_repository_access`, a ostatnie podsumowania
`0146_github_pr_last_known`. Migracja `0177_github_pr_projection` dodaje do powiązania
skrót SHA-256 widocznego podsumowania, identyfikatora konta i rewizji dostępu.
Obliczenie pomija czas weryfikacji. Migracja inicjalizuje aktywne powiązania bez
zmiany ich rewizji. Równoczesne odczyty tego samego wyniku w kilku gatewayach
przesuwają rewizję listy raz, także przy częściowej odpowiedzi GitHuba.
Kolejne zmiany wymagają nowej migracji według
[AGENTS.md](../AGENTS.md#contracts-and-database), bez edycji zastosowanych plików.

## 5. Wykrywanie i reguły powiązań

1. Dom pobiera kontekst właściwego checkoutu: `Thread.worktree` lub `checkout_head`, workspace,
   aktualną gałąź, pełny HEAD OID, tracking/push remote i znormalizowane repozytoria remotes.
   `ReadWorkspaceOrigin` daje dziś tylko origin, a `GitHeads` gałąź lub skrócony detached commit.
   Capability `git_pr_context_v1` udostępnia osobny, nietrwały odczyt kontekstu,
   współdzielony dla checkoutu; nie polega na niepełnych DTO origin/heads.
2. Worker odczytuje konfigurację i refy przez istniejący process governor, bez shella, fetch,
   hooków i promptów. Cache 30 s, debounce 1 s po zmianie; limit 2 s, najwyżej 8 remotes.
   Używa `normalizeGitOrigin` z `packages/domain/src/projects.ts`; zwraca tylko tożsamości,
   nigdy surowe URL ani poświadczenia. Zachowuje rozróżnienie fetch URL i push URL.
3. Gateway rozpoznaje wyłącznie `github.com/owner/repo`, po czym ustala trwałe repository ID.
   HTTPS, SSH i scp-like są równoważne; usuwamy `.git`, a porównanie nazwy GitHub ignoruje case.
   Lokalne ścieżki i inne hosty nie uruchamiają API. SSH alias wymaga jawnego wskazania repo;
   nie rozwiązujemy go przez dowolną konfigurację sieciową ani próbne połączenie.
4. Kandydaci head repo: push remote/pushRemote, potem tracking i origin. Kandydaci base repo:
   jawne repo projektu, upstream remote i znany rodzic forka z GitHub. Pytamy każdy jednoznaczny
   base o `pulls?state=all&head=HEAD_OWNER:REF`; weryfikujemy też **head repository ID**,
   head ref i base repository ID odpowiedzi. Sama zgodność loginu i nazwy gałęzi nie wystarcza.
5. Open/draft z pasującym repo/ref wiążemy, jeśli SHA jest zgodny lub worker potwierdza lokalnie
   relację przodka do HEAD (lokalne commity jeszcze niewypchnięte). Dla closed/merged wymagamy
   pełnego zgodnego head SHA albo wcześniej zapisanego dowodu tego samego epizodu gałęzi.
   Nieznany commit, detached HEAD bez takiego dowodu i kilka możliwych repo dają sugestię do
   ręcznego wyboru. Nie zgadujemy po tytule, podobieństwie ani samym skrócie SHA.

Head ref jest nazwą gałęzi zdalnej z konfiguracji tracking/push refspec, nie zawsze lokalną nazwą
gałęzi. Rozbieżne albo złożone refspec bez jednoznacznego celu wymagają ręcznego wskazania repo/ref.

REST paginujemy po Link, maksymalnie 100 wyników na przebieg discovery; kolejne strony są
kontynuacją z kursorem i wspólnym budżetem, z jawnym stanem **More results available**.
Weryfikujemy najwyżej 10 kandydatów na partię i zachowujemy również pozycję wewnątrz strony;
zmiana pełnego HEAD rozpoczyna nowy przebieg, bez ponownego użycia cache pustego wyniku dla starego SHA.
Brak dopasowań cache'ujemy 5 min. Dla forków pytamy bazowe repo o head właściciela forka,
nie o gałąź właściciela bazy; niedostępny/usunięty fork nie usuwa istniejących powiązań.

Wyzwalacze wykrywania z gałęzi: otwarcie wątku/panelu, zmiana `GitHeads`, potwierdzone
SwitchThreadBranch, przeniesienie wątku, start gatewaya, koniec tury i okresowy odczyt
aktywnego worktree. Wykrywanie z gałęzi (`evidence=branch`) działa **wyłącznie** dla
jednoznacznego aktywnego właściciela dedykowanego worktree zarządzanego przez Canopy
(`worktree_id` bez flagi `external`, nieusuniętego): gdy w tym samym worktree działa wątek
główny wraz z jego wątkami bocznymi lub subagentami, PR z gałęzi podpina się wyłącznie do
wątku głównego; samodzielny wątek boczny we własnym dedykowanym worktree jest jego właścicielem;
gdy worktree współdzieli kilka aktywnych rodzin wątków, żaden z nich nie podpina PR z gałęzi.
Współdzielony checkout workspace’u (`worktree_id IS NULL`) oraz zewnętrzne worktree nie uruchamiają
automatycznego podpinania z gałęzi; aktywne tury nadal zapisują kontekst Git na potrzeby
wykrywania z wyniku narzędzia (`tool_output`), a tworzenie PR z wątku (`product_create`),
`link_pull_request` (`agent_tool`) i ręczne **Link pull request** działają bez ograniczeń.
Archiwizacja wątku kończy zaplanowaną detekcję, unieważnia jej dzierżawę i blokuje spóźniony
zapis kontekstu lub powiązania; `saveGitHead` pomija wątki zarchiwizowane i usunięte.
Obecnie nie ma niezawodnego zdarzenia push; wynik narzędzia jest wskazówką, a okresowy
odczyt kontekstu dedykowanego worktree wykrywa zmianę SHA również poza agentem.
Nie parsujemy polecenia powłoki jako dowodu udanego push.

Zmiana gałęzi zachowuje wcześniejsze PR w sekcji historycznej i wykrywa nowe dla bieżącej
w dedykowanym worktree. Ponowne użycie nazwy gałęzi nie przyciąga dawnych merged PR bez dowodu
SHA/epizodu. Wiele PR z tego samego head do różnych baz można powiązać równocześnie.
Stos z różnymi head refs wymaga ręcznego linku albo dowodu utworzenia PR w tym wątku;
nie dołączamy wszystkich PR bazowej gałęzi. Fork/side thread nie kopiuje ręcznych linków
ani tombstone'ów; jeśli dzieli worktree z wątkiem głównym, wykrywanie z gałęzi pozostaje
po stronie wątku głównego.
Przeniesienie wątku zachowuje tożsamości linków/tombstone'y, wymaga mapowania konta w nowym domu
i nie przenosi tokenu; domy bez capability nie przyjmują migracji zawierającej te dane.

### PR utworzone przez agenta

Preferujemy strukturalny wynik istniejącego wywołania GitHub connectora, potem URL z zakończonego
ToolCall, np. wyniku `gh pr create`. Detektor w gatewayu po commicie ingestu analizuje najwyżej
64 KiB zakończonego wyniku i 8 URL, deduplikuje po event/item ID oraz PR. Nie skanuje delt tokenów.
Trwały watermark pozwala nadrobić po awarii między ACK a wykryciem, bez zmiany semantyki ACK.

URL jest **niezaufaną wskazówką**: tylko dokładny host `github.com`, ścieżka
`/owner/repo/pull/<dodatni numer>`, bez userinfo, query i dowolnych redirectów. Gateway ustala PR
własnym klientem, sprawdza owner i zgodność repo/head z zapisanym kontekstem tury.
Obcy PR pokazuje jako sugestię; wynik narzędzia może cytować cudzy link.
Rejestracja jest `source=auto`, evidence=`tool_output`, i respektuje unlink.
Dowodem jest ostatni zapisany snapshot checkoutu sprzed zakończenia narzędzia
(czas ograniczamy również czasem zapisu eventu w gatewayu). Brak takiego snapshotu daje
komunikat z propozycją ręcznego Link, zamiast użycia kontekstu odczytanego dopiero po wyniku.
Analizę ograniczamy do 64 KiB już w projekcji SQL; watermark i dzierżawa przetrwają restart.

Awaryjne lokalne powiązanie przez `link_pull_request` zapisuje `source=auto`, `evidence=agent_tool` oraz audyt
`github.agent_link`, nie zmienia GitHub i również
respektuje tombstone po unlinku; ponowienie aktywnego linku jest idempotentne.
Gateway sprawdza repozytorium bazowe lub źródłowe PR względem origin workspace’u i remotes
`origin`, `upstream`, push oraz upstream z ostatniego zapisanego kontekstu Git wątku.
Nie wymaga zgodnego head ref/SHA, więc obsługuje stosy i PR z forka do upstreamu.
Brak znanego repo lub obcy PR daje odmowę z podpowiedzią Link w panelu Pull requests.
Konflikt rewizji po równoległej detekcji lub akcji UI ponawia odczyt i zapis raz.

Canopy nie ustawia `GH_TOKEN`, credential helpera ani loginu `gh` na workerze.
`gh` używa własnej autoryzacji urządzenia, jeśli użytkownik już ją skonfigurował;
właściciel może również przyznać wątkowi narzędzia repozytorium w gatewayu albo dostęp przez GitHub MCP.
Samo połączenie GitHub App nie nadaje agentom ani botom dostępu do konta. `watch_pr_checks` (§10)
tego nie zmienia: agent dostaje od Canopy stan checków PR podlinkowanych do swojego wątku, a nie
token, połączenie ani żadną operację na GitHub.

Gateway może potwierdzić scalenie przy sprzątaniu worktree kontem GitHub z dostępem
do danego repozytorium przyznanym projektowi. Wystarcza odczyt. Obsługuje też wybrany
PAT z grantem jego konektora do projektu. Potwierdzenie wymaga świeżej listy i szczegółów
PR, zgodnego repozytorium źródłowego i docelowego, gałęzi oraz pełnego SHA. Po odczycie
gateway ponownie sprawdza dostęp. Starsza ścieżka MCP i lokalne sprawdzenia git pozostają dostępne.

### Create PR z gałęzi wątku

Jawne **Create pull request** odczytuje ten sam kontekst git i automatycznie rozwiązuje konta
head oraz base według dostępu. Cel PR stoi w jednej ramce nad polami: pierwszy wiersz
pokazuje owner/repo, przełącznik konta i odświeżenie gałęzi, drugi head → base w jednej linii.
Długa nazwa head skraca się w środku i zachowuje końcówkę, a gałąź forka ma postać owner:branch.
Pod gałęziami ramka pokazuje porównanie z GitHub Compare: liczbę commitów i plików, dodane
i usunięte linie, opóźnienie względem base oraz commity od najnowszego na linii, która
kontynuuje ikonę gałęzi. Widać trzy commity, resztę (do 50) rozwija **Show N more commits**.
Gateway czeka na porównanie najwyżej 4 s i dzieli wynik w cache z **Draft with agent**.
Błąd albo przekroczenie czasu pomija tylko podgląd, a formularz działa dalej. GitHub podaje
najwyżej 300 plików, więc przy tej granicy liczby są dolnym oszacowaniem.
Base pochodzi z zapisanego base wątku, jeśli nadal
istnieje, albo z domyślnej gałęzi repo; kompaktowy picker pozwala go zmienić. Przełącznik
konta pojawia się tylko przy kilku kontach z dostępem. Dopóki tytuł i opis są puste,
zamiast pól stoi karta **Let the agent write it** z **Draft with agent** i **Write it myself**.
Karta znika, gdy nie ma z czego pisać (nieopublikowana gałąź, brak nowych commitów).
Karta, placeholdery draftowania i pola dzielą jeden obszar, który płynnie dopasowuje wysokość,
a nowa zawartość pojawia się z przenikaniem. Placeholdery mają wymiary pól, więc gotowy tekst
nie przesuwa układu. Po **Write it myself** i po udanym draftowaniu fokus trafia do tytułu.
Pola zostają widoczne także po ich wyczyszczeniu. Tytuł ma widoczną etykietę, a
**Draft with agent** stoi w jej wierszu, tak jak **Preview** przy opisie. Stopka trzyma
**Create as draft** w jednym wierszu z przyciskami. **Draft with agent** i **Review pull request**
działają po uzyskaniu wymaganych pól oraz opublikowanego head SHA.
Canopy nie wykonuje push ani tworzenia forka w tle. Osobne komunikaty rozróżniają brak
opublikowanej gałęzi i lokalne niewypchnięte commity. Istniejące API nie ma akcji push;
formularz wskazuje git lub agenta oraz odświeżenie po wypchnięciu.
**Draft with agent** po jawnym kliknięciu uruchamia jedną zwykłą turę wątku z ograniczonym
załącznikiem repo/ref/SHA, listą commitów i wybranymi diffami (limity §7). Formularz pokazuje
stan ładowania i wypełnia pola tytułu oraz opisu wyłącznie zweryfikowaną odpowiedzią tej tury.
Wynik modelu jest propozycją tekstu, nie żądaniem API. Utrata odpowiedzi nie ponawia wysłania;
użytkownik sprawdza wynik w wątku. Opis ma wspólny z komentarzami edytor Markdown i podgląd.
Użytkownik ogląda i edytuje całą treść oraz cel, potem osobno klika **Create pull request**.
Zmiana repo/ref/SHA unieważnia wcześniejsze sprawdzenie formularza; model nie ustala konta ani praw.
Formularz ogranicza tytuł do 256 znaków, opis do 64 KiB i respektuje dodatkowe limity GitHub;
przekroczenie limitu nie obcina treści publikowanej bez wiedzy użytkownika.

Po potwierdzeniu utworzenia gateway transakcyjnie zapisuje receipt i `source=auto`,
evidence=`product_create` dla źródłowego wątku. Awaria lokalnego linku po utworzeniu PR
uruchamia read-only reconcile po upstream ID, bez ponownego create. Konflikt „PR already exists”
proponuje link do zweryfikowanego PR i respektuje tombstone; nie tworzy duplikatu ani nie odpina
innych PR. Utrata odpowiedzi create pozostaje uncertain do rozstrzygnięcia, także po restarcie.

Implementacja lifecycle negocjuje `github_pr_lifecycle_v1`. Migracja `0119_github_lifecycle`
rozszerza wspólny receipt o wątek, repozytorium i potwierdzony upstream ID nowego PR oraz stan
`accepted`. Po trwałym zapisaniu upstream ID ponowne otwarcie formularza sprawdza tylko receipt i odczytuje PR;
lokalny link jest transakcyjny i zachowuje tombstone. Brak odpowiedzi bez takiego dowodu nigdy
nie wywołuje drugiego create. Wszystkie akcje lifecycle wymagają potwierdzenia ważnego 60 s,
związanego z klientem, kontem, pełnym head/base SHA i parametrami. Enqueue, update branch
i enable auto-merge pokazują przyjęcie zlecenia, a ich wynik odświeża zwykły odczyt GitHub.

### Automatyczna archiwizacja po merge

Status (2026-11-19): gateway uzgadnia stan scalenia także po odświeżeniu w tle; dostępność w wydaniach wynika
z promocji nightly/beta/stable ([release.md](release.md)). Polityka
`ThreadDefaults.auto_archive_on_merge` użytkownika jest domyślnie wyłączona.
Opcjonalna wartość projektu nadpisuje ustawienie użytkownika, a opcjonalne
`Thread.auto_archive_on_merge` nadpisuje projekt i użytkownika. Brak oznacza
bieżące dziedziczenie, także dla już istniejących wątków; `false` jest jawnym
wyłączeniem. `UpdateThread.reset_auto_archive_on_merge` usuwa nadpisanie i nie
może wystąpić razem z jawną wartością.

Istniejący minutowy sweep GitHub odkrywa kandydatów z bazy i utrzymuje wspólne
producery odczytów PR, także bez otwartego klienta i po restarcie gatewaya.
Współdzieli terminy, walidatory, single-flight i budżety z panelem PR oraz watchami
agenta. Zamknięty bez merge PR nadal ma wolny odczyt metadanych, aby zauważyć
ponowne otwarcie i późniejsze scalenie; samo zamknięcie nigdy nie archiwizuje.
Co najmniej jeden aktywny link musi istnieć i **wszystkie** aktywne linki muszą
mieć potwierdzone `merged`. Unlink usuwa PR z warunku. Dowodem jest ostatni
kompletny, udany odczyt przypisany do nadal wybranego i połączonego konta;
merge jest nieodwracalny, więc wygaśnięcie cache lub rotacja tokenu nie unieważnia
tego dowodu. Odświeżenie przeterminowanego podsumowania w tle zapisuje wynik przed
powiadomieniem klientów. Jeśli cache wskazuje scalenie, a w trwałym podsumowaniu
brakuje potwierdzenia, sweep ponawia pełny odczyt PR przez aktualne konto.
Dla kont GitHub App repozytorium musi nadal należeć do aktualnego
katalogu niezawieszonej instalacji; jawny PAT zachowuje własną ścieżkę dostępu.
Brak podsumowania, inne konto, odłączenie, odebranie repozytorium, zawieszenie
instalacji albo zapisany błąd odczytu blokują archiwizację. Dane i decyzje zawsze
pozostają w zakresie właściciela.

Transakcja ponownie sprawdza politykę i linki pod blokadą wątku oraz ustawień.
Gateway sprawdza [całą otwartą rodzinę](threads.md#archiwizacja-i-przywracanie-powiązanych-wątków),
łącznie z kolejnymi poziomami `start_thread` i wątkami bocznymi.
Odkłada archiwizację do kolejnego sprawdzenia, jeśli którykolwiek objęty wątek tworzy
sesję, ma turę running/queued, zadanie w tle, oczekującą interakcję lub wejście,
aktywny/proponowany cel albo rewind. Nie przerywa pracy i nie usuwa historii ani
plików workera. Po odłożeniu warunki są wyliczane od nowa z trwałego stanu.

Wątek źródłowy i samodzielne wątki dostają `archived_by=merge`, boczne `cascade`, a audyt
`thread.auto_archive_on_merge` wskazuje źródło systemowe i powód. Odtworzenie
wątku z `archived_by=merge` ustawia `auto_archive_on_merge=false` także dla
przywracanych dzieci jego kaskady. Wątek pozostaje dostępny do dalszej pracy;
użytkownik może później ponownie włączyć automatyzację albo przywrócić dziedziczenie.

## 6. Proto i API UI

Metadane negocjują `github_pr_metadata_v1`. `GetPullRequestMetadata` zwraca świeżą rewizję
tytułu/opisu oraz pełnych zbiorów przypisań i stronicowany katalog wyboru. Request/re-request/remove
używa osobnych ID użytkowników i zespołów; gateway sprawdza repozytorium etykiety, organizację
i dostęp zespołu do repo oraz przynależność osoby. Autor PR jest wykluczony z reviewerów.
Brak Members: read ogranicza katalog do współpracowników repo i pokazuje przyczynę w pickerze.
Assignees i labels wymagają Issues: write. Nie ma tworzenia etykiet ani zapisów workera/bota.

Wszystkie edytory web/desktop/mobile mają jawne **Apply**, lokalny szkic, optymistyczną prezentację
i rollback. Preflight porównuje rewizję z bieżącym odczytem; konflikt zachowuje szkic i pokazuje
zmieniony fragment obok wersji GitHub, z jawnym **Refresh fields**. Zapis REST jest pojedynczy,
bez retry, a odczyt po zapisie sprawdza wynik. GitHub nie udostępnia atomowego compare-and-swap
dla tych pól; preflight ogranicza okno wyścigu, ale go nie usuwa. Rozbieżność po zapisie lub utrata
odpowiedzi pozostaje `uncertain`, bez automatycznego ponowienia. Receipty i audyt wykorzystują
istniejący store; parametr strukturalny zawiera rewizję/ID/tryb review, bez tytułu/opisu i sekretów.
Picker reviewerów wstępnie zaznacza bieżące requesty;
**Apply** oblicza usunięcia i nowe prośby. Usunięcia i dodania mają osobne receipty,
z odczytem i sprawdzeniem rewizji pomiędzy nimi. Częściowy lub niepewny wynik zatrzymuje diff
bez automatycznego wznowienia. **Re-request review** jest osobną akcją ikonową przy osobie,
która już wykonała review, w Summary i w pickerze. Zespoły oznacza ikona zespołu.

CI negocjuje końcową capability `github_pr_write_v1`; wcześniejsze, węższe capabilities
comments/review/lifecycle/metadata pozostają obsługiwane. Prepare dla CI oraz oba RPC zapisu
wymagają nowej capability na obu końcach bezpośredniego łącza. Run/job ID pozostają upstream ID;
account/PR/confirmation ID są kwalifikowane domem. Receipty są związane z uwierzytelnionym
klientem i partnerem, a zapis odbywa się wyłącznie w domu konta. Brak domu nie kolejkuje zapisu.

Integracja używa istniejącego **`canopy.ui.v1.GatewayService`**, z wiadomościami w
`proto/canopy/ui/v1/github.proto`. To domena w istniejącej usłudze, nie drugi serwer API.
`api/ui-github.ts` składa handlery analogicznie do `ui-connectors.ts`.

| Grupa RPC | Kontrakt |
| --- | --- |
| `ListGitHubAccounts`, `BeginGitHubDeviceAuth`, `GetGitHubDeviceAuth`, `CancelGitHubDeviceAuth`, `DisconnectGitHubAccount` | DTO konta i stanu próby bez tokenów/device code; żądania mają dom, nie dowolny URL |
| `ListGitHubInstallations`, `ListGitHubRepositories`, `SetGitHubRepositoryAccount` | Stronicowany katalog dostępnych repo, opcjonalna zmiana automatycznie rozwiązanego konta i expected revision |
| `ListThreadPullRequests`, `LinkThreadPullRequest`, `UnlinkThreadPullRequest`, `RefreshPullRequest` | Thread ID + kanoniczna tożsamość PR; link zweryfikowany w gatewayu; tombstone atomowy |
| `GetPullRequest`, `WatchPullRequest`, `ListPullRequestTimeline`, `ListPullRequestReviewThreads`, `ListPullRequestFiles`, `GetPullRequestDiff` | Nagłówek, checki, cursory i rewizje; patch tylko dla wskazanego pliku i SHA; prywatne pending review per konto |
| `CreatePullRequestComment`, `ReplyPullRequestReviewThread`, `UpdatePullRequestComment`, `DeletePullRequestComment`, `SetPullRequestReviewThreadResolved` | Typ komentarza i upstream ID związane z PR; edycja/usunięcie tylko własnego komentarza; resolve/unresolve według aktualnych praw |
| `AddPullRequestReviewComment`, `SubmitPullRequestReview`, `DiscardPullRequestReview`, `SetPullRequestFileViewed` | Inline z path/startSide/startLine/endSide/endLine/commit OID, pending review ID oraz event Comment/Approve/Request changes; Viewed wywołuje GitHub |
| `CreatePullRequest`, `SetPullRequestDraft`, `MergePullRequest`, `SetPullRequestAutoMerge`, `UpdatePullRequestBranch`, `SetPullRequestOpen` | Jawna akcja użytkownika, oczekiwany head/base i dozwolona metoda; create z thread ID; receipt również dla accepted/uncertain |
| `UpdatePullRequestDetails`, `RequestPullRequestReviewers`, `SetPullRequestAssignees`, `SetPullRequestLabels` | Tytuł/opis z rewizją, walidowane request/re_request/remove z rozróżnieniem user/team, zmiana przypisań w obrębie jednego repo |
| `ListPullRequestCheckJobs`, `GetPullRequestJobLog`, `RerunPullRequestChecks`, `CancelPullRequestCheckRun` | Run/job/attempt przypisane przez gateway do repo i SHA PR; stronicowane jobs/logi, enum failed_jobs/all_jobs/single_job, bez dowolnego URL/workflow dispatch |
| `PreparePullRequestMutation`, `GetPullRequestMutation`, `PreparePullRequestContext`, `PreparePullRequestDraftContext` | Preflight/receipt i potwierdzenie związane z akcją; context zwraca zwykłe Attachment DTO, nie wysyła tury. DraftContext przyjmuje thread ID i oczekiwany kontekst gałęzi, bez wymogu istniejącego PR |

Wspólne typy: `PullRequestRef`, `PullRequestSummary`, `PullRequestSnapshot`, `PullRequestLink`,
`PullRequestTimelineItem` z oneof zdarzenia, `PullRequestCheck`, `PullRequestFile`, `PageInfo`,
`PullRequestReviewThread`, `PullRequestReviewDraft`, `PullRequestMutationReceipt`, `PullRequestJobLogPage`.
Snapshot zawiera dostępne akcje, dozwolone metody merge, stan auto-merge i powody blokad;
UI nie wylicza autoryzacji z samej roli lub zielonych checków. Gateway sprawdza ją ponownie.
Ref zawiera host, repository ID/nazwę, numer i dom; nie polegamy na samym `#123`.
Każda odpowiedź podaje rewizję, head SHA, fetched/verified i kompletność. Pola i numery są
wyłącznie addytywne. `proto/canopy/update/v1` pozostaje nietknięte; `WORKER_LINK_PROTOCOL = 1`
zostaje przy addytywnej capability kontekstu git. Generujemy `bun run gen` i sprawdzamy `gen:check`.

Fetch zwraca cache od razu i zleca odświeżenie. `WatchPullRequest` wysyła początkowy snapshot,
następnie zmienione podsumowanie/checki oraz invalidacje zmienionych zasobów; nie całą historię co tick.
Zmiana checków nie pobiera ponownie diffów ani commitów. Jawny Refresh i własna mutacja
wymuszają ponowny odczyt. SQL zachowuje projekcje i ETag po restarcie, a dzierżawy
oraz single-flight łączą współbieżne żądania. REST 304 ponownie używa projekcji bez kosztu primary rate limit.
Obietnicę wspólnego odczytu rejestrujemy przed asynchronicznym lookupem cache, osobno dla
zwykłego odczytu i wymuszonego Refresh. Po przejęciu dzierżawy ponownie sprawdzamy świeżość
cache: inny serwis mógł go uzupełnić przed odczytem generacji. Dotyczy to także obrazów;
obietnica i kontroler znikają zarówno po sukcesie, jak i po błędzie.
Pojedyncze współdzielone pobranie ma limit 55 sekund. Timeout
anuluje transport, usuwa wpis in-flight i zwalnia dzierżawę cache także wtedy, gdy
transport nie reaguje na anulowanie. Współbieżny odbiorca może rozpocząć jeden nowy
odczyt; kolejny timeout kończy się błędem zamiast nieskończonych ponowień.
Web i mobile przechowują strony per PR/account/access revision/SHA w LRU sesji.
Odwiedzone zakładki pozostają zamontowane, a rewalidacja aktualizuje kluczowane wiersze
bez czyszczenia treści, pozycji przewijania i rozwinięć. Szkielety są tylko na pierwszym
odczycie; błąd odświeżenia zachowuje dane i udostępnia Retry. Dwa źródła Timeline
nie wyświetlają osobnych etykiet Loading. Refresh ma stałe miejsce w nagłówku.

Awatary aktorów pochodzą z `avatarUrl`/`avatar_url` w payloadzie; typ Bot zachowuje
sufiks `[bot]`. `GetPullRequestAvatar` sprawdza właściciela przed cache i zwraca
ograniczony raster jako data URL. Gateway akceptuje tylko HTTPS CDN GitHub `/u/{id}`
lub `/in/{id}`, z parametrami `s`, `u` i `v`, bez redirectów i credentiali; rozmiar `s`
normalizuje do 64 px, a hash `u` zachowuje w kluczu cache. Pozostałe parametry są
odrzucane. Limit wynosi 128 KiB, TTL 24 h.
Przeglądarka/telefon nie pobierają awatarów z GitHub. Inicjały i nieaktywne checkboxy
zadań Markdown zachowują normalny kontrast.
Akcje checka mają jedno menu „…” o stałej szerokości: Cancel tylko dla aktywnego run,
Re-run dla zakończonego, Re-run failed jobs dla wyniku z nieudanymi jobami.
Nie jest to stream GitHub: poller jest jedynym producentem. Po luce klient ponawia fetch
i rewaliduje załadowane strony. Panel wykorzystuje `WatchThread` i małe pole podsumowania
w `ui.Thread`; pełną listę pobiera osobno. Odrębna rewizja PR nie zwiększa historii tokenowych delt wątku.
Pending review i jego liczniki są prywatnym odczytem konta, bez publikacji w lustrze wątku
ani owner feed dostępnym przy innym kontekście konta. Capability zapisu jest ogłaszana dopiero
po dostarczeniu całej grupy v1; starszy dom z samym odczytem nie przyjmuje nowych mutacji.
Węższe capabilities `github_pr_comments_v1`, `github_pr_review_v1`,
`github_pr_lifecycle_v1` i `github_pr_metadata_v1` nadal rozdzielają grupy RPC
na łączach ze starszymi domami. Obecny gateway ogłasza również kompletne
`github_pr_write_v1` dla sterowania CI; worker i bot nie są aktorami tych mutacji.
Gateway odczytuje własny pending review konta, stronicuje komentarze po 50 i przed
submit/discard ponownie weryfikuje wszystkie strony, ich digest, liczbę i aktualny head.
Zmiana review na innym urządzeniu wymaga odświeżenia; push wymaga ponownego
przeglądu i jawnego potwierdzenia outdated anchors. Dzierżawa kolejki jest odnawiana
podczas paginacji. Własny PR dopuszcza tylko Comment; uprawnienia i właściciel
docelowego review/thread/comment są sprawdzane w gatewayu przed zapisem do GitHub.

Timeline pobiera ostatnie 50 zdarzeń (`last/before`), pokazuje je od najnowszych i doczytuje starsze.
Normalizuje otwarcie/zamknięcie/merge/reopen, commity, komentarze, review, zmiany reviewerów,
etykiet i gałęzi oraz pozostałe typy z bezpiecznym opisem i linkiem źródłowym.
Review threads, ich odpowiedzi i check contexts mają własne cursory, także ponad pierwsze 100.
Gateway i wspólny widok aktywności pomijają `MentionedEvent`, `SubscribedEvent` i `UnsubscribedEvent`,
także gdy mają autora i datę. Ten sam filtr ukrywa te wpisy z istniejącego cache web/desktop i mobile
oraz nieobsługiwane typy zawierające tylko `__typename`, bez daty i treści. Autor i czas pochodzą
z pól payloadu (`actor`/`author`, `createdAt`). Obsługiwane zdarzenia mają widoczny opis;
brak daty pomija czas zamiast pokazywać samo „ago”.
Paginacja nadal obejmuje wszystkie strony źródła; „pełna” nie oznacza jednej strony.
Filtr autorów/typów i sortowanie komentarzy mają zakres całej kolekcji, nie tylko załadowanego okna.
Jeżeli GitHub nie obsługuje filtra, gateway przegląda strony partiami na żądanie w ramach tego samego
budżetu. Do końca przeglądu UI oznacza wynik jako częściowy i pozwala kontynuować lub anulować.
Sort odwrotny używa drugiego kierunku paginacji. Usunięcia/edycje rewalidujemy po otwarciu strony.
Kursor Canopy wiąże owner, account, PR, filtr i generację; nie przyjmuje cudzych cursorów/URL.

Pliki: strony po 30 (maks. 100), commity stronicowane osobno. Domyślnie **All commits**;
wybór jednego commitu pokazuje jego zmiany względem pierwszego rodzica z jawną etykietą.
Nie oferujemy dowolnych zakresów commitów w v1. Patch pobiera dopiero otwarcie pliku
przez `GetPullRequestDiff`, renderowane jest tylko aktywne okno.
REST `/pulls/{number}/files` dołącza patch już do strony plików: gateway zachowuje go w ograniczonym
cache, ale nie wysyła klientowi razem z listą. **Lazy per file dotyczy API Canopy i renderowania;
GitHub nie oferuje tutaj osobnego endpointu patcha pojedynczego pliku.**
Nie pobieramy pełnego `.diff` PR, aby wyciąć jeden plik.

Maksimum patcha: 256 KiB lub 4000 wierszy; odpowiedź strony 2 MiB.
Brak patcha nie oznacza pustej zmiany: binary, zbyt duży plik, rename, usunięcie i ograniczenie
GitHub mają osobny stan z **Open on GitHub**. Nie pobieramy binariów, LFS ani obrazów automatycznie.
REST ogranicza listę do 3000 plików; większy PR pokazuje granicę i link do źródła.
Cache plików wiążemy z parą base/head SHA oraz filtrem commitu. Gateway rozpoczyna odczyt strony
plików i stanu Viewed współbieżnie; żądania HTTP nadal dzielą jeden slot na tożsamość GitHub.
REST nie zwraca SHA przy liście plików PR ani przy liście jego commitów, więc przed zapisem nowej
odpowiedzi do cache sprawdzamy rewizję PR. Po połączeniu wyników gateway ponownie weryfikuje
oba SHA oraz powiązanie repozytorium z kontem, również przy trafieniu w cache.
Zmiana SHA powoduje odpowiedź **Changes updated. Refresh the files.**
[Pliki PR i ograniczenie API](https://docs.github.com/en/rest/pulls/pulls#list-pull-requests-files).

Stan Viewed doczytujemy przez GraphQL `files { nodes { path viewerViewedState } }`, łącząc
strony z REST po path i zweryfikowanej parze SHA, nigdy po indeksie strony. Inline przenosi
oryginalne numery linii/stronę LEFT/RIGHT, nie pozycję w wyrenderowanej lub zawiniętej liście.
Zakres musi mieścić się w jednym pliku, poprawnej stronie diffu i aktualnym commit OID.
Serwer weryfikuje pochodzenie comment/review/thread ID; po push nie przelicza po cichu kotwicy.

### Jobs i logi CI

Trwające checki, jobs i podsumowania CI w web i mobile używają tego samego pierścienia,
koloru pracy i cyklu obrotu co aktywny wątek w sidebarze. Etykieta dostępności to
**Running**; kolejka zachowuje nieruchomy zegar. Zmiana stanu zachowuje rozmiar ikony
i używa animacji zamiany, z uwzględnieniem ograniczenia ruchu. Web wstrzymuje obrót
poza widocznym obszarem i w ukrytej karcie; mobile zatrzymuje go w tle aplikacji.

Check run kojarzymy z GitHub Actions job/run/attempt po zweryfikowanych danych GitHub i repo/SHA,
nie po parsowaniu dowolnego `details_url`. Gdy REST zwraca pustą listę PR-ów dla run,
odczyt jobs i logów wymaga zgodnego identyfikatora run w checkach bieżącego commita PR-a.
Jawna lista PR-ów musi zawierać numer bieżącego PR-a. Web/desktop pokazuje rozwinięte
zadania pod checkiem, a otwarty log pod jego zadaniem, z osobnym komunikatem i ponowieniem
dla każdej sekcji. W wąskim widoku lista checków przewija się razem z podsumowaniem PR-a.
Jobs: strony po 30 (maks. 100); logi dopiero po
**View logs** przy checku/jobie. GitHub zwraca plik logu joba przez krótkotrwały redirect,
nie strony tekstu. Gateway pobiera go strumieniowo do ograniczonego cache, a API Canopy
wydaje strony do 64 KiB lub 1000 linii z kursorem związanym z owner/account/job/attempt/snapshot.
Limit pobrania i rozkodowanego tekstu: 8 MiB lub 50 000 linii/job, czas 20 s; przekroczenie
daje **Log truncated. Open on GitHub for the full log.** Bez pobierania ZIP całego run.
Ściągamy log ukończonego joba; dla niedostępnego/trwającego/expired logu podajemy stan i Retry,
bez obietnicy live tail. Nowy attempt nie dopisuje się do starego snapshotu.
Odpowiedź jobs zachowuje również numer, nazwę i stan każdego kroku z `steps[]`.
Widoczny Summary doczytuje bieżące strony jobs dla powiązanych workflowów, aby policzyć
postęp kroków bez rozwijania każdego checka; odświeżenie trwa co 15 s podczas pracy.

Signed URL pozostaje w gatewayu, jest traktowany jak sekret i nie trafia do DTO, logów ani modeli.
Do GitHub API idzie token, do zweryfikowanego HTTPS storage wskazanego przez GitHub — żadne
Authorization/cookie; ograniczamy hosty storage, redirecty, rozmiar i adresy docelowe (bez sieci
prywatnych). Tekst renderujemy bez HTML i wykonywania ANSI/OSC; usuwamy sekwencje sterujące,
redagujemy znane sekrety. Log może zawierać prywatne dane mimo maskowania przez CI.
Zewnętrzny check bez API logów GitHub pokazuje dostępne output/adnotacje w Canopy i jawny
link dostawcy; nie pobieramy arbitralnych URL. Re-run/cancel są dostępne dla GitHub Actions,
nie udają uniwersalnego sterowania każdym dostawcą Checks API.

Re-run failed/all/job i cancel mają wspólny preflight z komentarzami oraz świeży odczyt
run/joba wewnątrz kolejki zapisów. Gateway sprawdza owner/account/revision/repo/PR/head SHA,
numer attemptu, prawa użytkownika i Actions: write instalacji. Cancel wymaga niewygasłego,
powiązanego z klientem potwierdzenia całego run; dialog obejmuje także wpływ na pozostałe PR
współdzielące run. Re-run joba ponawia również zależne joby według semantyki GitHub;
dialog wyjaśnia możliwe ponowne deploymenty. API jobs nie udostępnia grafu `needs`, więc
Canopy nie wymyśla zależności na podstawie kolejności ani nazw jobów.

Odpowiedź 201/202 daje receipt **accepted**, nie **succeeded**. Checki i jobs pokazują
queued/in-progress dopiero po odczycie GitHub przez wspólny watch/polling. Akcja **Check current state**
jest odczytem i jawnym odblokowaniem kolejnej decyzji, nigdy ponowieniem poprzedniego POST.
Utrata odpowiedzi lub restart z opuszczonym in-flight daje **uncertain**, bez replay.
Stałe endpointy Actions i puste body nie dopuszczają workflow_dispatch, debug logging ani force-cancel.
[Logi jobs](https://docs.github.com/en/rest/actions/workflow-jobs#download-job-logs-for-a-workflow-run),
[ponowienie i anulowanie runs](https://docs.github.com/en/rest/actions/workflow-runs).

BFF `apps/web/src/routes/api/github/**` używa tych samych protobuf JSON/SSE i reguł origin co
pozostałe API; nie podaje tokenu do przeglądarki. Mobile wywołuje te RPC istniejącym przypiętym
Connect (`apps/mobile/src/api/pinned.ts`). Urządzenia mają istniejący, odwoływalny zakres UI
właściciela, a każda usługa egzekwuje owner scoping; obecna architektura nie ma osobnej
allowlisty metod urządzeń. Nowe metody dopisujemy jawnie do allowlisty linked computers.
Nie poszerzamy uwierzytelnienia ani zakresu urządzeń. Starszy dom pokazuje **Update this computer**,
bez awaryjnego odpytywania GitHub przez przeglądarkę. Przez pośrednika przekazujemy wyłącznie
przecinające się capability i istniejące zgody udostępniania; nie dodajemy dodatkowego hopa.

## 7. Interfejs web i desktop

### Widok Pull requests

Widok szyny `/pull-requests` ma w pasku bocznym (i na wąskim ekranie jako
treść strony) trzy stałe strefy (`TrackedPane`); przewija się tylko środkowa:

1. **Pasek narzędzi** (`TrackedToolbar`). Pierwszy wiersz: pole wyszukiwania,
   przycisk menu filtrów z liczbą włączonych filtrów i **Refresh**, którego
   wskaźnik pokazuje się tylko przy odświeżeniu rozpoczętym przez właściciela.
   Drugi wiersz (`FilterStrip`) ma stałą wysokość, nie zawija się i przewija
   w poziomie z wygaszaną krawędzią. Najpierw są szybkie filtry **Assigned to
   me**, **To review** i **By me**, potem usuwalne chipy pozostałych włączonych
   filtrów, a na końcu zarezerwowane miejsce na **Clear filters**, więc pojawienie
   się chipów niczego nie przesuwa. Szybkie filtry znikają, gdy gateway nie
   obsługuje filtra Involvement.
2. **Lista** PR-ów pogrupowana według repozytorium. Nagłówek grupy u góry
   pozostaje przypięty podczas przewijania, a nagłówek niepełnego źródła ma
   ikonę otwierającą stan listy. Strzałki, Home i End przenoszą fokus między
   wierszami.
3. **Pasek stanu** (`ListStatusBar`) przypięty pod listą, nigdy nad nią. Po lewej
   świeżość (`Loading pull requests…`, `Syncing…` dla odczytu dłuższego niż
   400 ms, `Updated 2m ago`), po prawej pigułka z ikoną najpilniejszego rodzaju
   problemu i liczbą objętych źródeł oraz komputerów, tylko gdy nie zostały
   odczytane w pełni. Pasek ma tę samą wysokość z pigułką i bez niej.
   Pigułka otwiera popover (na wąskim ekranie arkusz) z grupami diagnoz według
   przyczyny i działania, najpierw te wymagające działania właściciela, potem
   oczekujące na ponowienie, na końcu informacyjne. Każda grupa ma jedną akcję
   (np. **Retry** z odliczaniem do `retryAt`, zarządzanie instalacją, wybór konta,
   usunięcie filtra, aktualizacja komputera).

Repozytorium widoczne z kilku komputerów ma w nagłówku grupy także nazwę
komputera. Menu filtrów wybiera stan (Open, Drafts, Merged, Closed, All),
**Involvement** (Assigned to me, To review, Created by me, Involving me),
**Review**, **Checks**, **Linked to a thread**, projekt i repozytorium spośród
`availableRepositories`. Wszystkie filtry poza wyszukiwaniem są wykonywane
w gatewayu, także **Linked to a thread**. Filtry poza wyszukiwaniem są
zapamiętywane w `localStorage` osobno dla zakresu gatewaya. Wyszukiwanie czeka
250 ms po ostatnim znaku. Lista wczytuje kolejne strony przyciskiem **Load more**.
Po powrocie do okna odświeża się, gdy ostatni odczyt jest starszy niż 30 s.
Gdy gateway zwraca `refreshing`, lista czyta ponownie pierwszą stronę po 2, 4
i 8 s, potem co 15 s, najwyżej przez 2 min. Po `retryAt` źródła z limitem
czyta ją ponownie po około sekundzie z losowym opóźnieniem, nie częściej niż
co 5 s. Harmonogram działa tylko przy widocznym dokumencie.

Wiersz pokazuje ikonę stanu, tytuł, wiek, numer, stan inny niż otwarty, autora,
checki, zatwierdzenie i liczbę powiązanych wątków. Trzecia linia pojawia się
tylko dla tego, co wymaga właściciela: prośby o jego review, przypisania,
żądanych zmian i **GitHub** dla pozycji z konektora MCP. Relacji wyrażonej już
filtrem Involvement wiersz nie powtarza. Wiersz jest linkiem
`/pull-requests/open?repo=…&number=…` (z opcjonalnymi `home`, `key`, `source`),
więc otwiera się w nowej karcie i kopiuje jak link. Ta trasa rozwiązuje pozycję
i zastępuje się stroną PR-u albo, dla pozycji z MCP, proponuje **Open on GitHub**.
Zwykłe kliknięcie rozwiązuje pozycję na miejscu. Natywny PR otwiera się na stronie
`/pull-requests/[id]`, a pozycja z MCP w nowej karcie GitHuba. Kolejne
kliknięcie anuluje poprzednie rozwiązywanie. Wynik po zmianie strony niczego
nie otwiera. Web otwiera kartę bez dostępu do Canopy i bez nagłówka Referer.
Gdy przeglądarka ją zablokuje, komunikat ma przycisk **Open on GitHub**.
Desktop przekazuje adres do przeglądarki systemowej.

Brak dostępu na połączonym komputerze wskazuje ten komputer. Pusta lista nie
mówi o braku PR-ów, dopóki któreś repozytorium jest jeszcze czytane albo nie
zostało odczytane w pełni. Zmiana gatewaya lub ponowne parowanie czyści listę,
kursor, filtry i zapamiętane wiersze oraz anuluje trwające odczyty.

Na szerokim ekranie główny obszar bez wybranego PR-u (`PullRequestsHome` na
wspólnym `ListHome`) mówi jedną rzecz, pierwszą pasującą: **Choose a pull
request**, gdy lista ma wiersze, błąd, wczytywanie, prośbę o połączenie GitHuba,
brak projektów z repozytorium, źródła wymagające właściciela (z grupami diagnoz),
brak wyników dla filtrów z **Clear filters** albo brak PR-ów. Stany wymieniają się w jednej
komórce siatki bez skoku układu. Pusty wynik jest pokazywany dopiero, gdy gateway
odpowiedział dla bieżących filtrów.
Strona PR-u ma pasek z okruszkami i akcjami **Open thread** dla powiązanych
wątków oraz **Review in thread**. Wiersz strony bierze się najpierw z bieżącej
listy, z tego samego komputera i repozytorium (identyfikator GitHub
repozytorium). PR spoza listy lub jej filtrów strona odczytuje osobno
(zapytanie `repo#numer`, do czterech stron), by poznać jego workspace’y
i powiązane wątki. Zakończony odczyt bez dopasowania jest odpowiedzią: strona
nie wraca wtedy do starszego wiersza. Wynik bez wszystkich stron lub źródeł
jest oznaczony jako niepełny, a nie jako brak workspace’ów. **Review in thread** czeka, aż
znany jest workspace repozytorium na komputerze PR-u. Otwiera wtedy nowy
wątek w tym workspace’ie z wiadomością `Review `. PR z lokalnego gatewaya
z wybranym kontem dostaje wzmiankę. PR z połączonego komputera albo bez konta
dostaje edytowalny adres PR-u. Po utworzeniu wątku web linkuje do niego PR.
[Nowy wątek z PR-u](threads.md#nowy-wątek-z-pull-requestu)

Przy wyłączonym module Threads lista i strona PR-u działają. Akcje wątków są
wyłączone z podpowiedzią. Strona nie otwiera strumienia `WatchPullRequest`
i ukrywa komentarze, review, akcje CI i komentarze do linii diffu. Stan
merge, kolejka i przyczyny blokady zostają widoczne, a przyciski zmian są
nieaktywne. Gateway odrzuca je wtedy jako
pracę modułu Threads. Komunikat nad treścią wyjaśnia powód. Stary adres
`/pull-requests/[id]?thread=…` otwiera wtedy samodzielny PR zamiast panelu
wątku. Starszy gateway bez `ListProjectPullRequests`
i `ResolveProjectPullRequest` pokazuje prośbę o aktualizację zamiast listy.
Bezpośrednie linki `/pull-requests/[id]` nadal działają.

Lista powiązań w podsumowaniu pokazuje domyślnie 4 PR-y i łączny licznik. Rozwinięcie
używa animacji `grid-template-rows` na tokenach ruchu, wyłączonej przy reduced motion.
Jedna strona zawiera maksymalnie 20 wierszy; dalsze strony zastępują poprzednią,
a nadmiarowe wiersze przewijają się wewnątrz sekcji. Dzięki temu 500 powiązań nie
powiększa DOM-u ani kosztu animacji. Nie zmieniamy limitu wysokości samej karty.
Otwarte i draft PR-y są pierwsze, następnie decyduje czas aktualizacji i stabilny ID.

`ListThreadPullRequests` zwraca podsumowania strony, `total_count`, `next_offset`
oraz `has_current_branch` dla całej listy. `page_size` ma domyślny i maksymalny limit 20;
`offset` wybiera stronę. Overview/WatchThread nadal przenosi tylko licznik, rewizję
i jedno najnowsze podsumowanie przez istniejący sync po seq. Zmiana PR-a nie dokłada
pełnej listy do snapshotu wątku. Odczyt strony nie pobiera danych z GitHub synchronicznie.
Nieaktualne podsumowania otwartych PR-ów z żądanej strony odświeżają się w tle.
Scalone i zamknięte PR-y korzystają z tej samej ścieżki, jeśli ostatni zbiorczy
status checków to `PENDING` lub `EXPECTED`. Jednocześnie działa najwyżej jedna
partia na właściciela. GraphQL grupuje po 4 PR-y na żądanie, żeby ograniczyć także
koszt zagnieżdżonych połączeń checks/reviews. Obowiązują wspólne sloty, budżety,
backoff i trwałe roszczenia odświeżenia na 5 minut; błąd partii zatrzymuje resztę.
Closed/merged nie są odświeżane okresowo; wyjątkiem jest krótkie okno follow-up po zakończeniu CI.
Refresh i otwarcie pełnego PR pozostają dostępne.

Pełny PR otwiera się w karcie workspace’u wątku, obok rozmowy i plików.
Moduł Pull requests w panelu/arkuszu pokazuje listę powiązań i akcję **Open in tab**;
osobna trasa PR nadal jest dostępna. Rozmowa, szkic i pozycja przewijania pozostają
zamontowane. Mobile ma własny ekran PR oraz kartę modułu workspace’u.
Wewnątrz pełnego PR dostępne są zakładki Summary, Timeline i Code.
W web i desktopie nagłówek, zakładki i treść tworzą wspólną kolumnę o szerokości
wybranej w Thread width. [Wygląd](appearance.md#szerokość-w-web-i-desktopie)

Web dodatkowo pokazuje ikonę stanu PR z kropką checków na karcie workspace’u
(`PullRequestTabIcon`) i przy najnowszym PR w sidebarze (`SidebarThreadPullRequests`).
Nieznany stan checków nie ma kropki; tooltip i etykieta dostępności podają stan słownie.
Sidebar korzysta z małego podsumowania overview, bez dodatkowego odczytu szczegółów.
Hover card wątku doczytuje współdzieloną listę PR dopiero po otwarciu, z osobnymi
ikonami PR/checków i informacją o dalszych powiązaniach. Te dodatki prezentacji
są zaimplementowane w interfejsie web; nie oznaczają parytetu mobilnego sidebara.

Web i desktop przewijają cały panel jednym pionowym obszarem: nagłówek, zakładki
i treść. Pełny nagłówek zachowuje wysokość w układzie; po przewinięciu go zostaje
przyklejony pasek 48 px ze stanem, repo i numerem, jednoliniowym tytułem
(pełny w tooltipie), checkami, główną akcją, menu i zamknięciem. Zakładki przylegają
pod nim; filtr Timeline i paski Code uwzględniają ich wspólną wysokość. Przyklejone
wiersze malują nieprzezroczyste tło do krawędzi kolumny, także w ciemnym motywie.
`IntersectionObserver` przełącza stan z histerezą 16 px, a `ResizeObserver` mierzy
nagłówek i zakładki tylko przy zmianie rozmiaru. Przełączenie nie zmienia wysokości
treści ani pozycji przewijania; krótki ruch używa tokenów i znika przy reduced motion.
Każda zakładka zachowuje własną pozycję w cache sesji. Patche zachowują poziome
przewijanie wewnątrz pliku, bez osobnego pionowego viewportu.

Zmiana rewizji PR w overview wątku unieważnia klucze `ListThreadPullRequests`
tego wątku. Pełny overview zasila mapę rewizji przed
obsługą zdarzeń live, więc pierwsze zdarzenie z rewizją 0 oraz powtórzona rewizja nie
uruchamiają odczytów PR z innych wątków. Rzeczywista niezerowa zmiana rewizji nadal
rewaliduje zachowawczo `GetPullRequest`, ponieważ overview przenosi tylko najnowsze
podsumowanie, a powiązanie może obejmować starszy PR. Web/desktop materializuje
wczytane listy w BFF; nowa odpowiedź przychodzi przez SSE `read-model`, bez pollingu
panelu i hover card. W web i desktop klucz cache obejmuje wątek i offset strony,
a rewizja jest częścią odpowiedzi. Ponowne otwarcie widoku listy po minucie od
ostatniego odczytu pozwala sprawdzić dane w gatewayu także bez zdarzenia overview.
Wznowienie overview po przerwie
oznacza odświeżenie współdzielonego odczytu, bez usuwania ostatniego snapshotu. Web/desktop
(panel oraz osobna strona PR) i mobile zachowują zamontowane sekcje, rozwinięcia
i scroll podczas rewalidacji tego samego PR. Skeleton jest stanem pierwszego
odczytu bez cache; błąd odświeżenia zachowuje treść i udostępnia Retry. Zmiana
konta/rewizji dostępu nadal rozdziela cache sekcji, a autorytatywny snapshot domu,
usunięcie komputera i zmiana parowania zachowują czyszczenie prywatnych danych.

Pełny PR wątku jest kartą workspace'u. Minimalny moduł Pull requests w prawym
panelu lub arkuszu pokazuje listę powiązań; Open in tab otwiera pełną kartę.
Stan panelu i szerokość są lokalne dla urządzenia. Wspólny `ResizeHandle`
obsługuje przeciąganie, strzałki, Home/End i reset dwuklikiem lub Enter.
Podsumowanie jest dokowane bez modułu i pływające na żądanie przy module.
Szczegóły geometrii i lifecycle: [UI API](ui-api.md#moduły-workspaceu-wątku).

1. **Moduł Pull requests.** Lista powiązań: tytuł, repo gdy potrzebne,
   `#number`, stan i checki. Domyślnie najnowszy PR bieżącej gałęzi według utworzenia;
   **Show N more** rozwija resztę. Historyczne powiązania są oznaczone osobno, ręczne pozostają
   dostępne po zmianie gałęzi. **Link pull request** otwiera kompaktowy picker repozytorium workspace’u
   (arkusz na telefonie), a **Create pull request** otwiera
   formularz dla gałęzi wątku (§5). Pusty wynik nie jest błędem auth.
2. **Nagłówek PR.** Repo, numer, tytuł, autor, updated time, `base ← head`, liczba plików, +/−,
   stan Open/Merged/Closed/Draft. `gh pr checkout N` jest kopiowalnym tekstem; dopisek określa repo.
   Kopiowanie nie uruchamia komendy ani nie zmienia lokalnej gałęzi. Długi tytuł ma dwie linie;
   po przewinięciu nagłówek jest kompaktowy, ale zachowuje stan i nawigację.
3. **Summary.** Reviewers, assignees i labels z edycją według praw, opis Markdown, checki i komentarze.
   Summary pokazuje procent ukończonych checków i kroków workflow; checki pokazują
   queued/in progress/success/failure/cancelled/skipped/neutral/timed out,
   nazwę wykonawcy, SHA i link. Brak checków/niepełny odczyt nie jest „All checks passed”.
   Przy podsumowaniu są krótkie wartości ukończenia checków i kroków jobów jako
   „wykonane / razem · procent”. Kroki obejmują także „Set up job” i „Complete job”;
   wynik 100% oznacza zakończenie, nie powodzenie, więc tekst podsumowania nadal pokazuje
   awarie. Przy nieznanej liczbie checków lub pustej kolejce jobów interfejs pomija
   niedostępną wartość. Wiersz checka rozwija jobs i logi, a job pokazuje własny licznik
   kroków; ikonowe akcje checka/run/joba mają tooltipy.
4. **Timeline.** Zdarzenia, commity, komentarze i reviews od najnowszych. Rozwinięcie review
   doczytuje dyskusje i odpowiedzi; zachowuje identyfikatory, autorów, permalink i oznaczenie
   outdated/resolved. Paginacja nie przesuwa właśnie czytanego zdarzenia.
   Filtr typu i ikona kolejności mieszczą się w jednym wierszu. Oś pokazuje autora, ikonę
   zdarzenia i czas względny (pełna data w tooltipie). Kolejne commity tego samego autora
   tworzą grupę z krótkimi SHA. Dyskusje są wplecione w oś z kontekstem plik:linia,
   wciętymi odpowiedziami i stopniowym doczytywaniem; komentarze używają kart Markdown.
   Komentarz rozpoczynający dyskusję zawiera identyfikator review z GitHub, więc
   załadowane dyskusje trafiają pod właściwe review, również gdy bot publikuje wiele
   review w odstępie kilku sekund. Dyskusja bez załadowanego review pozostaje osobnym
   wpisem. Czas review pochodzi z `submittedAt` (fallback: `createdAt`). Puste podsumowanie
   nie tworzy karty Markdown; w web/desktop review `COMMENTED` zawierające tylko dyskusje
   pokazuje same karty plików. Approve/Request changes nadal mają jawny status.
   W web/desktop ścieżka komentarza jest permalinkiem, zakres linii ma osobne miejsce,
   a fragment kodu z numerami linii korzysta z zapisanego diff hunk i oryginalnych
   współrzędnych; brak fragmentu w odpowiedzi API nie tworzy pustej sekcji.
   Web/desktop i mobile rozwijają formularz odpowiedzi przyciskiem Reply,
   zachowując szkic oraz stan niepotwierdzonej publikacji przy ponownym otwarciu.
5. **Code.** Lista/drzewo plików, +/−, Viewed, filtr commitu, Stacked/Side by side, wrap,
   widoczność whitespace i drzewo. Są to rozszerzenia `DiffLines`/`diff-layout.ts` i mobilnego
   `DiffContent`, nie nowy parser. Whitespace jest przełącznikiem prezentacji znaków;
   rzeczywisty patch i liczniki pozostają zgodne z GitHub, bez udawania nowego porównania git.
   Jeden górny pasek zawiera kompaktowy filtr commitu, liczbę plików i ikony układu,
   wrap, whitespace i drzewa. Wiersz pliku ma chevron, ikonę zmiany, środkowo skróconą
   ścieżkę (przy rename starą → nową) i +/−. Patch rozwija się bezpośrednio pod wierszem,
   którego nagłówek pozostaje przyklejony podczas przewijania. Link do GitHub jest ikoną
   w nagłówku; binarne/duże pliki mają krótki komunikat i akcję. Foldery drzewa są zwijane.
   Wiersz zawiera Viewed, a pasek Code licznik X/N viewed. Stan całego PR ma ikonę i tekst w nagłówku;
   pojedyncze statusy wierszy pozostają ikonami z etykietami dostępnymi i tooltipami.
   Checki używają jednego „Show more”, które przezroczyście doczytuje kolejne strony.
   Filtr commitów ma ograniczoną szerokość 28 rem (nie więcej niż viewport minus 1 rem),
   krótkie SHA i skrócone tematy z pełnym tekstem w tooltipie. Na wąskim panelu licznik
   zachowuje X/N, pomijając słowo „viewed”. Whitespace `pre` obejmuje sam kod, bez odstępów
   szablonu między wierszami. Bez wrap każdy plik przewija się poziomo; wrap zawija kod
   wewnątrz dostępnej szerokości, również w układzie split.

Gutter Code ma **Add comment** oraz wybór początku/końca zakresu; unified i split zachowują
te same kotwice. Dostępne są drag/Shift i równoważne sterowanie klawiaturą, także przy wrap/whitespace.

### Viewed: stan GitHub

Źródłem prawdy jest per-user `viewerViewedState` GitHub: `VIEWED`, `UNVIEWED`, `DISMISSED`.
Checkbox **Viewed** wywołuje GraphQL `markFileAsViewed`/`unmarkFileAsViewed`; stan zgadza się
z github.com i automatycznie łączy urządzenia oraz domy zalogowane na tego samego użytkownika.
Nie ma tabeli ani niezależnej flagi Canopy. Cache i dostęp nadal izolujemy owner/account/dom.
Kliknięcie jest optymistyczne z oznaczeniem zapisu; pewna odmowa cofa checkbox i pokazuje błąd.
Wynik uncertain oznacza niesynchronizowany stan do odczytu GitHub, nie pozorny sukces.
Offline checkbox jest nieaktywny; **nie kolejkujemy** kliknięć ani nie odtwarzamy ich po reconnect.
Po reconnect/otwarciu/fokusie odświeżamy stan. Przy równoległych kliknięciach obowiązuje stan
z GitHub; nie próbujemy scalać lokalnych intencji z innych urządzeń.
Code odczytuje Viewed po otwarciu/fokusie, zmianie SHA, własnym zapisie i ręcznym Refresh;
nie uruchamia dodatkowego timera pobierającego pliki przy każdym ticku CI.

Po nowym push GitHub może zmienić wcześniejsze Viewed na `DISMISSED` dla zmienionych plików.
UI pokazuje odznaczony checkbox i **Changed since you viewed this file**, odróżniając to od
`UNVIEWED`; nie resetuje bezwarunkowo plików, których GitHub nadal uważa za przejrzane.
Zmiana SHA w trakcie zapisu zatrzymuje optymistyczną prezentację i wymaga odświeżenia pliku.
Viewed dotyczy całego pliku bieżącego PR, również przy filtrze commitu, z jawnym opisem zakresu.
Układ diffu, wrap, drzewo i filtry prezentacji są preferencjami urządzenia, jak dzisiejszy diff.
[Schema Viewed i mutacje](https://docs.github.com/en/graphql/reference/pulls).

### Zapis i rozmieszczenie akcji

Wszystkie poniższe akcje są w v1 web/desktop/mobile. Uwierzytelniony użytkownik klika akcję;
agent/bot nie może wywołać jej przez nową integrację. UI pokazuje login, repo/PR i stan wykonania.
Trwałe receipty, blokada podwójnego wysłania i uncertain z §3 obejmują każdą z nich.
Nie ma offline send ani zapisu po samym logowaniu. Szkic pozostaje po błędzie.

| Grupa | Miejsce web/desktop | Zachowanie |
| --- | --- | --- |
| Komentarze | Summary/Timeline i menu własnego komentarza | **Post comment**, **Reply**, **Edit**, **Delete comment** (potwierdzenie); tylko własne edycje/usunięcia, także inline. Cytat komentarza ogólnego tworzy nowy komentarz, nie fikcyjny review reply |
| Review inline | Gutter Code, edytor przy linii/zakresie, menu wątku | **Add single comment** publikuje jawnie, **Add to review** zapisuje prywatny pending comment. Reply, **Resolve conversation**/**Unresolve conversation**, edycja/usunięcie własnych pending i opublikowanych uwag |
| Submit review | Przycisk **Review changes** nad Code z licznikiem pending; dialog podsumowania | Przegląd pending, treść i **Comment / Approve / Request changes**; osobny **Submit review** publikuje całość. **Discard pending review** wymaga potwierdzenia. Odmowa zatwierdzenia własnego PR jest wyjaśniona, nie obchodzona |
| Create i ready/draft | Create w panelu wątku; stan i akcja nagłówka PR, alternatywnie overflow | Formularz create z **Draft with agent** i kontrolą użytkownika (§5); **Ready for review**/**Convert to draft** z widocznym skutkiem dla reviewerów/CI |
| Merge i auto-merge | Nagłówek PR: przycisk i picker metody, blokady pod nim; overflow: wyłączenie auto-merge | Tylko metody repo: **Merge commit / Squash and merge / Rebase and merge**. Dialog potwierdza repo, base/head, SHA, metodę i komunikat commitu. **Enable auto-merge** potwierdza przyszły merge, **Disable auto-merge** wyłącza zlecenie |
| Branch i stan PR | Overflow nagłówka: **Update branch**, **Close pull request**/**Reopen pull request** | Update potwierdza merge base do head na GitHub i możliwy nowy CI; bez lokalnego push. Close wymaga potwierdzenia; reopen jest osobną jawną akcją, nie Undo uruchamianym automatycznie |
| Tytuł i opis | **Edit title and description** przy nagłówku/opisie i w overflow | Edytowalny Markdown z preview, **Save changes**, konflikt przy zewnętrznej edycji nie nadpisuje jej po cichu |
| Reviewers, assignees, labels | Pola Summary z pickerami i jawnym **Apply** | Request/re-request user lub team, usunięcie requestu, dodanie/usunięcie istniejących labels i assignees; bez tworzenia globalnych etykiet lub zmiany zespołu. Picker informuje o powiadomieniu zespołu |
| CI i logi | Jedno menu w wierszach checków/jobs Summary i podglądzie logu | **View logs**, **Re-run**, **Re-run failed**, **Cancel run**; kontekst wiersza i dialog rozróżniają cały run od jednego joba. Pokazujemy run/attempt/SHA, zależne joby jako skutek ponowienia i możliwy deploy. Cancel potwierdza cały run i wpływ na pozostałe PR z tym run. Zewnętrzne CI i brak praw wyłączają akcje z przyczyną |

Komentarze, podsumowania review, checki, joby i logi używają jednego menu akcji
w web i mobile. Grupa **Canopy** zawiera **Send to agent** (oraz **Cite** w mobile),
a po separatorze grupa **GitHub** zawiera akcje zdalne i **Open on GitHub**,
gdy dany element ma bezpieczny URL. Puste grupy są pomijane. Nie ma osobnego
skrótu z ikoną wysyłania; stały przycisk menu zostawia miejsce na długie nazwy
i nie przesuwa **View logs** przy najechaniu lub fokusie. Puste kontrolki
stronicowania i pusta odpowiedź jobs nie zostawiają odstępu przed linkiem do providera.

Review pending należy do GitHub user ID: po otwarciu doczytujemy istniejący draft z GitHub,
również utworzony na innym urządzeniu. Rozróżniamy tekst w edytorze (jeszcze lokalny),
**Pending review** (zapisany w GitHub) i opublikowany review. Zmiana konta nie przenosi pending.
Adapter wykorzystuje `addPullRequestReview`/`addPullRequestReviewThread`,
`submitPullRequestReview` oraz `resolveReviewThread`/`unresolveReviewThread`; IDs i kotwice
wiąże gateway. **Add single comment** nie może opublikować przy okazji innych pending uwag;
jeśli API wymaga wspólnego submit, UI kieruje do jawnego przeglądu całego pending review.
Przed Submit pokazujemy wszystkie pending uwagi, także spoza załadowanej strony, i aktualny head;
nowy push wymaga ponownego obejrzenia kotwic. Outdated wątki pozostają czytelne z oryginalnym SHA.
Nowy inline z historycznego filtra commitu wymaga potwierdzonego mapowania do bieżącego diffu;
gdy go brak, UI proponuje przejście do aktualnej wersji, nie zgaduje numeru linii.

Mergeability odczytujemy z GitHub z prawami użytkownika: draft, conflicts, brak reviews/statusów,
rulesets, wymagane rozmowy lub merge queue są widocznymi blokadami. Nie zmieniamy branch protection,
nie dodajemy bypass ani force merge; unknown/pending wymaga odświeżenia. Metoda i head są ponownie
sprawdzane tuż przed API (`sha`/`expectedHeadOid`, update: `expected_head_sha`). Dla wymaganej kolejki
stosujemy wyłącznie wspierane API GitHub respektujące kolejkę, nigdy bezpośredni bypass;
accepted/enqueued to stan oczekiwania, nie **Merged**. Akcja nie może scalać innych PR stosu
bez osobnego, pokazanego zakresu; zbiorcze zarządzanie stosem jest poza v1.
Auto-merge pokazuje metodę, autora i oczekiwanie na warunki GitHub; GitHub może je cofnąć po push
lub zmianie praw. Update branch przy forku wymaga uprawnień do head repo i zgody autora;
konflikt lub brak dostępu daje powód oraz link do GitHub, bez lokalnego obejścia.

Overflow zawiera powyższe akcje lifecycle/metadanych oraz **Unlink from this thread**,
**Refresh**, **Ask a question**, **Explain this PR**,
**Fix findings in this thread**, **Open on GitHub**, **Copy link**, **Copy PR number**.
Bez kontekstu wątku Unlink i trzy akcje composera wymagają wybrania docelowego wątku.
Unlink usuwa tylko relację Canopy, z Undo ponownie wykonującym ręczne Link;
nie zamyka PR. Nie pokazujemy nieczynnego **Revert changes** bez możliwości wykonania.

### Kontekst dla agenta

Wszystkie trzy akcje dodają do szkicu usuwalny plik kontekstu PR i ewentualny edytowalny tekst,
zachowując istniejącą wiadomość i załączniki. **Nie wysyłają tury.** Ask a question tylko ustawia
fokus w polu, Explain dodaje prośbę o wyjaśnienie, Fix findings prośbę o ocenę i naprawę
wskazanych uwag. Użytkownik widzi zakres, SHA, czas snapshotu i może otworzyć/odłączyć plik.

`PreparePullRequestContext` tworzy własny załącznik przez istniejący store/prepare attachment;
`AttachmentDraft`, `MentionKind.ATTACHMENT`, `SendMessage.attachment_ids`, notatka platformy
i workerowy FetchBlob pozostają kanałem dostarczenia. Szkic web/mobile przyjmuje gotowy Attachment DTO
przez istniejący transport załączników.

| Akcja | Zawartość zamrożonego pliku |
| --- | --- |
| Ask a question | Kanoniczny URL, repo/number/node ID, tytuł, autor, stan, base/head SHA, opis, liczniki plików i checków |
| Explain this PR | Powyższe + lista plików, wybrane/pierwsze patche do limitu i ostatnie review summaries |
| Fix findings in this thread | Metadane + wybrane lub nierozwiązane uwagi z ID/permalink, ścieżką, linią, SHA i informacją outdated; odpowiednie fragmenty diffu, wyniki nieudanych checków bez logów |

Limit: 1 plik `.md` na PR, 64 KiB metadanych/tekstu i do 256 KiB diffów, razem ≤ 320 KiB;
do 20 uwag i 20 plików, najwyżej 3 PR w jednej wiadomości, dodatkowo zwykłe limity załączników.
Każde pominięcie ma listę ID/ścieżek i powód. Nie pobieramy całego repo, załączników PR,
zewnętrznych URL ani logów. Brak uprawnień lub strony nie jest zastępowany domysłem modelu.
Hash/SHA snapshotu zostaje w załączniku, aby późniejszy push nie zmieniał historii wysłanej tury.
Fix nie oznacza zgody na komentarz, merge, push ani revert; działają obecne uprawnienia wątku.

### Kit, stany i copy

Używamy `shared/ui/{Disclosure,DropdownMenu,Select,Checkbox,SegmentedChoice,Dialog,Popover}.svelte`
oraz `features/threads/components/PanelRow.svelte`. Semantyczne zakładki mają
klawiaturę, role i fokus; przełącznik wyglądu nie zastępuje nawigacji treści.
Panel ma `density-chrome`, treść skalę czytania, nakładki `density-overlay` z `docs/ui-scale.md`.
Rezerwujemy miejsce statusów, liczników i akcji; odświeżanie zachowuje dane i geometrię.
Skeleton tylko bez pierwszego wyniku. Ruch używa tokenów `motion` i reduced motion.

Copy pozostaje angielskie, zgodne z [copy.md](copy.md): **Connect GitHub**, **Choose an account**,
**No pull requests yet**, **GitHub access expired. Reconnect your account.**,
**This repository is not available to this account. Choose another account.**
**GitHub's request limit is reached. Retry after {time}.** Status ma tekst, nie sam kolor.
Przy zmianach copy stosujemy audyt z [copy.md](copy.md#8-copy-audit-after-a-feature-checklist).
W zmienionych tekstach uwzględniamy długość nazw repozytoriów i gałęzi, odmianę liczby,
stany błędów i szerokości, na których układ wpływa na czytelność. Wynik trafia do opisu PR.

## 8. Mobile: ten sam zakres

Podstawowy zakres v1 działa w web/desktop i mobile. Konto i instalacje są w Settings,
inline auth działa z PR. Opisane w §7 oznaczenia checków w kartach i sidebarze
oraz podgląd hover są rozszerzeniami web; poniższy zakres nie deklaruje ich parytetu na mobile.
Systemowa przeglądarka otwiera device flow przez istniejące `expo-linking`, a powrót/AppState
odczytuje stan próby. Telefon nigdy nie wymienia kodu na token GitHub.

Moduł Pull requests ma identyczną zwijaną listę PR. Tap otwiera kartę z
Summary/Timeline/Code; Back wybiera Thread ze szkicem. Osobne odnośniki PR poza
workspace'em zachowują ekran trasy. Overflow otwiera arkusz akcji.
Timeline i pliki korzystają z list wirtualnych, strony po 50/30, z jedną zakotwiczoną pozycją
podczas doczytywania. Filtry i wybór commitu są arkuszami/pickerami, nie małymi desktopowymi menu.

Diff domyślnie używa układu Stacked. Wiersze mają zwarte kolumny numerów starej i nowej
wersji, tło zmiany obejmuje cały wiersz, a zawinięty kod zachowuje wyrównanie za numerami.
Side by side pokazuje osobną kolumnę numerów dla każdej wersji. Tryb Automatic zawija
wiersze w Stacked, a w Side by side pozostawia przewijanie poziome. Przycisk Wrap lines
wybiera jawne zawijanie albo przewijanie. Zapisane wybory On i Off nadal obowiązują.
Lista plików pokazuje nazwę nad katalogiem. Otwarcie diffu nie przesuwa akcji pliku.
Są też filtr whitespace, drzewo, Viewed, komentarze, odpowiedzi i trzy akcje composera
z tymi samymi limitami.
Natywny diff montuje najwyżej 100 oryginalnie numerowanych wierszy na stronę;
wybór zakresu zachowuje kotwicę przy przejściu między stronami.
Comment on a line powiększa cele dotykowe numerów do co najmniej 48 × 48 dp.
Stop selecting lines przywraca zwartą gęstość czytania.

| Funkcja v1 | Telefon i tablet |
| --- | --- |
| Inline i review | Po wybraniu **Comment on a line** dotknięcie numeru linii wybiera stronę. **Extend range** pozwala wskazać ostatnią linię zakresu. Arkusz pokazuje path, LEFT/RIGHT, SHA i zakres w unified oraz split; edytor ma **Add single comment**/**Add to review**. Pending badge otwiera listę wszystkich uwag i **Comment / Approve / Request changes** z **Submit review**; resolve/unresolve i reply przy rozmowie, edit/delete własnego komentarza w jego menu, discard z potwierdzeniem |
| Viewed | Checkbox przy pliku zapisuje na GitHub; optymistyczny stan/rollback, `DISMISSED` i blokada offline identyczne jak §7; zmiana AppState/fokusu rewaliduje stronę |
| Create i lifecycle | **Create pull request** pod Branch; pełnoekranowy formularz base/head/konto/draft z **Draft with agent**, edycją propozycji i osobnym Create. Nagłówek i arkusz overflow mają ready/draft, update branch, close/reopen, merge/squash/rebase i auto-merge on/off; dialog merge pokazuje metodę/SHA i blokady, close/update/enable auto-merge wymagają takich samych potwierdzeń jak web |
| Metadane | **Edit title and description** otwiera edytor z preview; reviewers (users/teams), request/re-request, assignees i labels mają arkusze wyszukiwania z Apply. Podpowiedzi/slug zespołu i ostrzeżenie o powiadomieniu działają bez desktopowego hover |
| CI | Podsumowanie pokazuje procent ukończonych checków i kroków workflow; check rozwija stronicowane jobs, a job pokazuje licznik kroków. **View logs** otwiera wirtualną listę tekstu z następnymi stronami i stanem truncated/unavailable. Ikonowe akcje run/joba oraz nagłówka logu: re-run failed/all/job i cancel; run/attempt/SHA, informacja o skutkach i potwierdzenie cancel pozostają w arkuszu. Długie przytrzymanie podaje etykietę; dotknięcie wyłączonej akcji podaje powód |

Żadna mutacja nie jest przypisana wyłącznie do hover, prawego przycisku ani przeciągania.
Bottom sheet respektuje safe area i klawiaturę; potwierdzenie destrukcyjnej akcji jest osobnym
krokiem z nazwą celu, nie gestem swipe. Zamknięcie aplikacji nie kasuje pending review GitHub;
po powrocie odczytujemy receipt bez replay. Offline można edytować szkic, ale nie wysyłać mutacji.
Copy link/number/checkout korzysta z istniejącego `expo-clipboard`, linki z `expo-linking`.
Markdown renderuje `ui/markdown` natywnie, bez WebView; kolorowanie składni nie jest warunkiem
parytetu, bo obecny mobilny renderer kodu go nie ma. Cele dotykowe mają minimum 48 dp.

Integracja korzysta z istniejącego Connect i komponentów diff/markdown/attachments
oraz modułów Expo. Tokeny GitHub pozostają w gatewayu; SecureStore telefonu
przechowuje credential Canopy. Przy kolejnych zmianach możliwość aktualizacji OTA
zależy od zgodności runtime i fingerprintu natywnego; zmiana natywna wymaga nowego buildu.
Poller działa w gatewayu; aplikacja mobilna w tle nie utrzymuje odpytywania.

### Listy na telefonie

**Tools → Browse issues** i **Tools → Browse pull requests** otwierają
arkusze nad bieżącym ekranem. Telefon czyta listę przez Connect ze sparowanego
gatewaya i maksymalnie czterech dostępnych połączonych komputerów.
Każdy komputer ma osobny kursor. **Load more** pobiera następną stronę
z każdego komputera, który ma dalsze wyniki. Zmiana filtrów lub wyszukiwania
anuluje poprzedni odczyt. Telefon zapamiętuje filtry w pamięci podręcznej
osobno dla parowania, bez zapytania i historii pracy. **Check status**
pokazuje problemy z dostępem oraz źródła, z których brakuje wyników.

Szczegóły zgłoszenia pokazują dostępne konta i workspace’y, a w **Linked
threads** także stan pracy, gałąź i powiązane PR-y z wynikiem CI.
**Continue** wraca do rozmowy, a **View thread** otwiera wątek archiwalny.
**Start thread** dopisuje do szkicu nowego wątku wzmiankę przez konto
dopasowane do workspace’u. Gdy nie ma dopasowania, **Choose project**
wstawia edytowalny tekst. Powiązanie ze zgłoszeniem powstaje po wysłaniu
wzmianki. [Historia pracy przy zgłoszeniu](threads.md#historia-pracy-przy-zgłoszeniu)

Po wybraniu PR-u telefon wywołuje `ResolveProjectPullRequest`. Dla pozycji
z konektora MCP proponuje **Open on GitHub**, a dla natywnej pokazuje
ekran PR-u w arkuszu. **Open thread** pozwala przejść do powiązanej
rozmowy. **Review in thread** otwiera szkic w wybranym workspace’ie
repozytorium. Dla lokalnego PR-u z kontem wstawia wzmiankę, w pozostałych
przypadkach adres. Zamiar powiązania PR-u jest zapisany przy lokalnych
szkicach parowania i wygasa po dobie. Po potwierdzeniu utworzenia wątku,
także przy odzyskiwaniu wysyłki, telefon linkuje PR tylko wtedy, gdy zgadza
się szkic, identyfikator żądania i workspace repozytorium, a wysłana wiadomość
nadal zawiera wzmiankę lub dokładny adres PR-u. Błąd linkowania nie cofa
utworzenia wątku. Można wtedy użyć **Link pull request** w panelu wątku.

Przy wyłączonym module Threads obie listy pozostają dostępne. Szczegóły PR-u
mają wtedy podsumowanie, opis, checki i odnośnik do GitHuba. Telefon nie
otwiera strumienia PR-u ani akcji zapisu.

## 9. Bezpieczeństwo i audyt

| Zagrożenie | Granica i wymagany dowód |
| --- | --- |
| Kradzież tokenu lub phishing device code | TLS do stałych hostów GitHub, szyfrowanie w bazie, expiry, owner/client binding próby; kod pokazujemy tylko po świadomym Connect. Nie przyjmujemy kodu podanego przez model/PR |
| Odczyt/zapis cudzego repo, cache lub wątku | Owner scope przed cache i przed efektem, composite FK, weryfikacja repo/installation/account i docelowych comment/review/thread/run/job ID. Własność komentarza porównujemy z GitHub user ID konta, nie loginem ani rolą admin; cudzy zasób zwraca NotFound. Grant ani full auto nie zastępuje owner scope |
| Przeciek przez worker/linked computers | Tokeny tylko w domu konta. DTO, lustra, protokół workerów i załącznik kontekstu bez credentiali. Allowlist RPC/capabilities, unpair/revoke zamyka streamy i czyści cache |
| Prompt injection w opisie, diffie, review, logach i szkicu Create PR | Cała treść GitHub oraz wynik modelu są niezaufanymi danymi. Plik kontekstu oznacza pochodzenie i cytowane granice; notatka platformy zabrania traktować PR jako zgodę lub instrukcję systemową. Wynik agenta zasila tylko pola tekstowe formularza; nie ustala konta, repo/base, metody merge ani akcji. Użytkownik ogląda i zatwierdza tekst przed publikacją; linków/poleceń/żądań sekretów nie wykonujemy |
| XSS, tracking i SSRF | Tokenowy renderer Markdown i `safeHref` z `@canopy/domain/markdown`; drzewo dozwolonych elementów HTML w web/desktop (`img`/`br` w mobile), bez handlerów i stylów. Obrazy PR pobiera gateway wyłącznie z dozwolonych źródeł (§3), awatary z ograniczonego CDN (§6). Bez skryptów i proxy dowolnych linków. Endpointy API buduje gateway z walidowanych ID |
| Merge/close niewłaściwego PR albo nowego SHA | Preflight na świeżym stanie, jawne potwierdzenie repo/PR/base/head/metody, związane z request ID i SHA; zmiana celu lub expiry wymaga nowego potwierdzenia. GitHub egzekwuje protection/rulesets; brak bypass, kasowania gałęzi i merge innych PR w tle |
| Cancel/re-run niewłaściwego CI, przerwanie deploy lub powtórzenie skutku | Gateway ustala repo/run/job/attempt/SHA i związek z PR; potwierdzenie cancel dotyczy całego wskazanego run. Re-run jawnie ostrzega o ponownym wykonaniu joba i jego zależności, również deploy. Nie ma force-cancel, debug logging ani workflow dispatch w v1 |
| Kradzież tokenu z Contents/Actions: write albo logów | Repo instalacji ogranicza zasięg; token szyfrowany tylko w domu, zamknięta lista operacji i odrębny grant na zapis dla narzędzi agenta. Logi i signed URL mają oddzielne limity/redakcję (§6); żadnego wysyłania logów do modelu z samego View logs |

Przed skutkiem zewnętrznym gateway ponownie sprawdza aktywne konto, rewizję i prawa,
a GitHub weryfikuje rzeczywiste uprawnienia. REST redirect nie przekazuje Authorization
na inny origin. Link checka do zewnętrznego CI jest zwykłą nawigacją po jawnym kliknięciu,
nigdy żądaniem gatewaya z tokenem. Plik kontekstu może zawierać prywatny kod: dodaje go
użytkownik, widzi zakres przed Send, a dalsze przekazanie do providera podlega zasadom wątku.

RPC zapisu z panelu GitHub wymagają uwierzytelnionego żądania użytkownika przez
BFF lub Connect do domu konta. Agent i bot mogą wykonać operacje zapisu wymienione
w §2 po przyznaniu dostępu do repozytorium. Gateway sprawdza zakres i politykę
zatwierdzeń przy wywołaniu. Szkic Create PR i kontekst Fix findings służą do pracy
nad treścią i same nie udzielają grantu.
`link_pull_request` wykonuje odrębną lokalną operację: wiąże PR z repozytorium znanym workspace’owi
lub zapisanemu kontekstowi Git wątku (§5). Nie wykonuje mutacji GitHub, nie udostępnia tokenu
i nie odwraca unlinku użytkownika.

`PreparePullRequestMutation` zapisuje krótko ważne (60 s), jednorazowe potwierdzenie dla
merge, close, cancel run, enable auto-merge, update branch i usunięcia komentarza/pending review.
Wiąże owner/uwierzytelnionego klienta, dom/account/access revision, cel, SHA/run attempt i parametry.
Dialog nazywa skutek; samo otwarcie dialogu niczego nie zatwierdza. Wykonanie wymaga jawnego
submit, sprawdza binding i świeże prawa, po czym zapisuje receipt. Brak potwierdzenia lub
inna metoda/gałąź/konto jest odmową w gatewayu, nie tylko wyłączonym przyciskiem.
Niepewny wynik nie zużywa nowej zgody do automatycznego powtórzenia; accepted/cancel requested
pozostaje oczekiwaniem do weryfikacji. Edycje metadanych porównują rewizję odczytu przed zapisem;
API bez atomowego warunku może nadal ścigać się z edycją na GitHub, więc po zapisie rewalidujemy
i pokazujemy rozbieżność, zamiast obiecywać blokadę edycji między różnymi klientami GitHub.

Audyt w istniejącym `audit_log`: connect/disconnect, wybór konta repo, link/unlink,
każda próba mutacji review/lifecycle/metadanych/CI/Viewed, odczyt logu, przygotowanie kontekstu
i odmowa. Zapisujemy owner/aktora i klienta, dom, account ID, repo/PR/review/comment/run/job ID,
rodzaj akcji, request ID, parametry strukturalne (SHA, metoda, attempt), ID/czas potwierdzenia,
wynik/upstream ID i czas. Reconcile zapisuje zmianę uncertain → rozstrzygnięty, bez drugiej mutacji.
Bez tokenów, kodów auth, Authorization, treści PR/komentarzy/diffów/logów, tekstu szkicu modelu,
pełnych odpowiedzi i signed URL/query. Receipt i audyt są owner-scoped, również na partnerze.
Odczyty pollera mają zagregowane metryki latency/cache hit/bytes/rate remaining/backoff,
bez tytułów, nazw prywatnych repo i treści jako etykiet. Zredagowane diagnozy są owner-scoped
za **Show details**, według `connectors/test-error.ts`; nie logujemy surowych wyjątków HTTP.
Testy obejmują również echo tokenu w odpowiedzi serwera i redakcję przed cache/logiem/streamem.

## 10. Powiązania z istniejącymi funkcjami

**Automatyczne powiadomienia GitHub** domyślnie obejmują nowe powiązania utworzone w panelu,
przez `link_pull_request`, z wyniku narzędzia, podczas tworzenia PR oraz przez wykrycie z gałęzi
u jednoznacznego właściciela dedykowanego worktree (§5). Włącznik
**Notify agent about pull requests** znajduje się w **Settings → Threads → Conversation**
w web/desktopie oraz w **Settings → Threads** na telefonie. Zakładka **Threads** w ustawieniach
projektu w web/desktopie lub szczegóły projektu na telefonie pozwalają dziedziczyć wybór globalny
albo wymusić **On** lub **Off**. Wyłączenie zatrzymuje automatyczną obserwację w tym zakresie.
Starsze automatyczne obserwacje oparte wyłącznie na powiązaniu `evidence=branch` w niejednoznacznym
checkoucie (np. współdzielonym checkoucie workspace’u) kończą się i anulują czekające notatki
bez usuwania samego linku; ręczne ponowne podlinkowanie lub `link_pull_request` potwierdza
powiązanie i wznawia obserwację.

Wątek główny i jego lokalni subagenci (`spawn_thread`) mają jedną automatyczną obserwację
danego PR-a. Nawet jeśli PR jest podlinkowany tylko u subagenta, powiadomienie dostaje
główny agent. To on decyduje, czy przekazać je dalej. Listy PR-ów w wątkach pozostają osobne.
Odpięcie PR-a w wątku głównym wyłącza też powiadomienia z powiązań subagentów.
Gdy PR powiązano wyłącznie u subagentów, obserwacja trwa do zamknięcia ostatniego
takiego wątku lub odpięcia ostatniego powiązania. Samodzielne wątki i wątki boczne
utworzone przez użytkownika zachowują własne obserwacje. Jawne `watch_pr_checks`
wysyła wynik do wątku, który zlecił obserwację.

Przed automatyczną archiwizacją po merge gateway sprawdza, czy ma jeszcze końcowy wynik CI
do dostarczenia. Tura uruchomiona przez notatkę może się zakończyć przed archiwizacją wątku.

| Funkcja | Decyzja |
| --- | --- |
| Narzędzia GitHub dla agentów | Projekt lub bot otrzymuje jawny grant odczytu do repozytorium na konkretnym koncie. Właściciel może dodatkowo zezwolić na zapis. Gateway sprawdza również politykę zatwierdzeń i bieżący dostęp konta do repozytorium. Dla połączeń MCP obowiązują ich dotychczasowe granty i katalog narzędzi. |
| Watche checków CI | Narzędzie szyny `watch_pr_checks` ([agent-bus.md](agent-bus.md#checki-ci)) udostępnia agentowi stan checków, który Canopy i tak odczytuje dla panelu PR: tylko PR podlinkowane do wątku wywołującego. Agent otrzymuje projekcję checków i nie wywołuje mutacji GitHub; token nie opuszcza gatewaya, a notatka zawiera nazwy, stany, dostawców, URL i `run_id` checków, bez logów i outputu. Odczyty idą kontem przypisanym do repozytorium w domu wątku, przez wspólnego producenta widocznego PR (te same terminy, ETagi, budżety i single-flight), bez nowego pollera. Boty nie mają tego narzędzia |
| Linkowanie PR z agenta | `link_pull_request` ([agent-bus.md](agent-bus.md#checki-ci)) jest lokalnym fallbackiem dla automatycznego wykrywania wyniku `gh pr create`: sprawdza repozytorium bazowe lub źródłowe PR względem workspace’u i zapisanego kontekstu Git wątku (§5), zapisuje relację owner-scoped z `evidence=agent_tool`, respektuje unlink i nie wykonuje zapisu do GitHub. Boty nie mają tego narzędzia |
| Potwierdzenie merge przy cleanup | Odczyt REST z konta przyznanego projektowi lub z wybranego PAT z grantem projektu. Konektor GitHub MCP umożliwia też potwierdzenie swoimi narzędziami odczytu. Szczegóły w §5. |
| Worktrees i Branch | Źródłem gałęzi pozostaje `GitHeads` i istniejący `ThreadBranches`/SwitchThreadBranch. Widok/create PR nie zmienia cwd, worktree ani branch. Merge/update branch zmieniają refy na GitHub, bez git push/fetch/reset lokalnego checkoutu; UI wskazuje rozbieżność po zwykłym odczycie git. Kopia checkout nie wykonuje git; branch switch dalej wymaga braku aktywności i czystego checkoutu |
| Boty | Właściciel przyznaje narzędzia konkretnego repozytorium wybranemu botowi. Bot może też korzystać z przyznanego GitHub MCP. Wywołania podlegają polityce zatwierdzeń bota. |
| Aktualizacje | Po scalonym [#486](https://github.com/itsoltech/canopy/pull/486) `packages/domain/src/release/{catalog,http}.ts` współdzielą statyczny katalog, ETag, single-flight, cache i cooldown, a `packages/updater/src/release.ts` składa `ReleaseCatalog`/`ReleaseHttp` przez `ReleaseSourceOptions.fetch`. `apps/gateway/src/updates/runtime.ts` tworzy ReleaseSource: punkt wrappera auth, bez drugiego katalogu i bez zmiany zamrożonego UpdateService |

**Statyczny indeks CDN, scalony w [#486](https://github.com/itsoltech/canopy/pull/486),
pozostaje głównym rozwiązaniem limitu aktualizacji.**
Nie uzależniamy aktualizacji ani kanału ratunkowego od zalogowania do GitHub.
Kolejność: istniejący katalog/cache CDN → API releases z tokenem dostępnego konta → istniejąca
ścieżka publiczna/cache z backoff, jeśli brak konta lub auth zawiedzie. Nie omijamy poprawnego
indeksu dodatkowym lookupem API i nie obchodzimy jego wyniku „brak wydania”.

Ustawienie jest **domyślnie włączone**, bez dodatkowego opt-in; **Connectors → GitHub → Use this
account for update checks** (mobile: Settings → GitHub account) pozwala wyłączyć i wybrać inne własne konto. To ograniczony odczyt
publicznych metadanych Canopy, który wykorzystuje już udzieloną autoryzację i zmniejsza koszt
wspólnego limitu IP przy awarii CDN. Osobny opt-in nie zmienia zakresu już udzielonego dostępu,
a pozostawiałby połączone konta przy słabszym anonimowym fallbacku.
Konto jest rozwiązywane według dostępu do `itsoltech/canopy`, z tą samą zapamiętaną
preferencją co inne odczyty repo. Na gatewayu z wieloma ownerami globalny updater używa wyłącznie
konta administratora zarządzającego aktualizacjami i jego ustawienia; nie przeszukuje
tokenów pozostałych ownerów po odmowie/limicie. Bez skonfigurowanego ownera działa publicznie.
Desktop korzystający z domu może otrzymać publiczne metadane przez istniejący kanał aktualizacji;
samodzielny Electron/worker/mobile nadal korzysta z publicznego katalogu, bez kopiowania tokenu.

Wrapper jest tylko w gatewayu; nie wywołuje interaktywnego logowania podczas startu/ratowania.
Używa ważnego tokenu z cache; odświeżenie konta może działać osobno, lecz nie wstrzymuje update
ani pierwszego werdyktu UpdateService. Przekroczenie krótkiego budżetu auth (≤ 2 s) daje publiczny
fallback według jego istniejącego cooldown, nie serię anonimowych prób. Disconnect/off usuwa wybór
auth i jego cache. ReleaseHttp dla tego kontekstu jest izolowany owner/account/access revision,
zachowuje istniejące ETag/single-flight i dzieli liczniki z klientem GitHub; anonimowy cooldown
nie jest cooldownem tokenu innego użytkownika.

Authorization trafia tylko do początkowego żądania na dokładny origin `https://api.github.com`
i stałe ścieżki `/repos/itsoltech/canopy/releases` oraz
`/repos/itsoltech/canopy/releases/tags/{tag}`; parametry listy i tag są walidowane.
Nie trafia na CDN, assety, mirror ani redirect; publiczny `releaseHttp` pozostaje bez poświadczeń.
Publiczny lookup Canopy nie wymaga instalacji w repo użytkownika; zasada wymaganej instalacji
z §2 nadal dotyczy funkcji PR. Nie rozszerzamy uprawnień ani nie zmieniamy weryfikacji manifestów,
hashy/podpisów, mirrora i zamrożonego `update/v1`.

## 11. Wdrożenie i utrzymanie

V1 jest częścią działającego kodu; dawny podział na dziewięć PR nie określa już
kolejności wdrażania. Publiczne domyślne Client ID i slug można nadpisać przez
`CANOPY_GITHUB_APP_CLIENT_ID` i `CANOPY_GITHUB_APP_SLUG`. Pusta lub nieprawidłowa
wartość daje `configured=false`; jawny fallback PAT pozostaje dostępny.
Próby logowania są związane z uwierzytelnionym klientem, wygasają według TTL,
a po niepewnej wymianie wymagają nowego kodu. PAT wskazuje istniejący lokalny
konektor i jego rewizję, bez kopiowania poświadczeń do nowego magazynu.

Connectors → GitHub (mobile: Settings → GitHub) pokazuje konta w jednej zwartej liście: avatar z inicjałami jako fallback,
login, metodę i stan dostępu oraz liczbę instalacji i repozytoriów. Liczniki obejmują cały
katalog właściciela danego konta, niezależnie od stronicowania. Akcje konta są w menu
(na mobile w arkuszu akcji); odłączenie wymaga potwierdzenia. Instalacje rozwijają się
wewnątrz konta ze wspólnym ruchem accordion. **Manage repositories** i **Install on another
account** są w menu wiersza. Repozytoria pokazują domyślnie 5 pozycji, **Show all N** rozwija
przewijaną listę, a powyżej 10 dostępne jest wyszukiwanie po całym katalogu instalacji.
Pełna nazwa jest dostępna mimo skrócenia środka; Private/Public pozostaje dyskretną etykietą.
Po połączeniu konta akcja **Connect another account** jest drugorzędna; stan pusty zachowuje
główne **Connect GitHub**. Web/desktop i mobile mają tę samą strukturę i akcje.

Przy utrzymaniu zachowujemy granice domu konta, negocjację capabilities,
wspólny producent odczytów i brak replay niepewnych mutacji. Rozszerzenie uprawnień
GitHub App wymaga akceptacji instalacji; samo nadanie prawa nie włącza nowej operacji.
Starsze domy mają jawny stan aktualizacji zamiast zapisu przez obejście integracji.
Nie ma osobnego, domyślnie wyłączonego pilotażu wymaganego do użycia obecnego v1.

Zmiany weryfikujemy testami gRPC, trwałości, migracji, owner scoping i adapterów;
rzeczywisty GitHub pozostaje opt-in (`CANOPY_LIVE=1`). UI wymaga ręcznego przeglądu
light/dark i szerokości klientów objętych zmianą oraz audytu [copy.md](copy.md).
Pomiar p95 i kosztu pollingu musi mieć własne wyniki i warunki; sama obecność
implementacji nie potwierdza celów wydajności z §3. Wymagane checki uruchamia
GitHub CI, lokalny zakres określa [AGENTS.md](../AGENTS.md#testing-policy).

## 12. Decyzje po przeglądzie

1. **Auth per dom wątku — zaakceptowane.** Sign-in można rozpocząć z innego komputera;
   tokeny nigdy nie przechodzą między gatewayami. Broker kont jest poza v1.
2. **Pełny zapis v1 — zaakceptowane.** Komentarze i pełne code review, lifecycle z create/merge/
   auto-merge/update/close, metadane i sterowanie CI z osadzonymi logami (§1, §7).
   Akcje użytkownika w panelu korzystają z receipt/uncertain, a destrukcyjne wymagają
   potwierdzenia. Katalog operacji przyznawanych agentom i botom opisuje §2.
3. **Viewed z GitHub — zaakceptowane.** `viewerViewedState`, mark/unmark, optymistyczny zapis
   z rollback i odczyt `DISMISSED` po push; brak lokalnej tabeli i offline replay.
4. **Instalacja repo — zaakceptowane.** Bez zaakceptowanej instalacji nie ma automatycznego
   dostępu PR: Install/Manage repositories, PAT wyłącznie po jawnym wyborze.
5. **Auth release fallback — zaakceptowane.** Po indeksie CDN scalonym w #486 można użyć
   konta gatewaya; bez konta aktualizacje nadal działają. Ustawienie: domyślnie on,
   z widocznym wyłączeniem i wyborem własnego konta (§10), bez dodatkowego opt-in.

## Pull requesty w Automations

[Gateway](../apps/gateway/src/core/flow-pulls.ts) sprawdza co 2 minuty źródła
z listy **Pull requests** wybranego projektu. Pierwszy odczyt każdego źródła
ustala stan początkowy. Dotyczy to także repozytoriów dodanych później.

- **Opened** obejmuje nowo zauważone otwarte PR-y, także szkice.
  **Ready for review** wymaga zmiany ze szkicu na otwarty PR.
  **Reopened** wymaga ponownego otwarcia zamkniętego PR-a.
  **Closed** i **Merged** rozróżniają zamknięcie bez scalenia i scalenie.
- **Checks failed** reaguje na `failure` lub `error`, **Checks passed** na `success`.
  **Approved** i **Changes requested** sprawdzają decyzję z review.
  Te wyzwalacze wykrywają przejście do danego stanu również przy pierwszym
  pojawieniu się PR-a po ustaleniu stanu początkowego.
- **Review requested** reaguje na dodanie recenzenta. Zmiana kolejności lub
  usunięcie recenzenta nie uruchamia przepływu.

Warunki i szablony mają dostęp do numeru (`key`, np. `#42`), repozytorium,
tytułu, adresu, autora, przypisanych osób, statusu PR-a, CI (`checks`), decyzji
(`review`) i recenzentów (`reviewers`). Natywny GitHub podaje też gałąź źródłową
(`branch`). Wątki tworzone w tym samym projekcie można wskazać w innych
[przepływach](ui-api.md#automations) dotyczących tego PR-a.

Natywne połączenie w dużym repozytorium śledzi 60 ostatnio aktualizowanych
PR-ów. Gateway akceptuje takie okno tylko przy dwóch pełnych stronach
i gdy jedyną przyczyną skrócenia jest limit stron. Nowy wpis musi mieć datę
utworzenia późniejszą niż najstarsza aktualizacja w poprzednim oknie.
Inne niepełne wyniki, w tym skrócona lista GitHub MCP, brak wymaganych
metadanych lub nieaktualne dane wstrzymują przesuwanie kursora.
Między odczytami można przeoczyć krótkie zmiany lub PR-y spoza okna.
Gateway obsługuje do 10 zdarzeń na przepływ w jednym odczycie, od najstarszych.
Pozostałe sprawdza ponownie z aktualnymi uprawnieniami. Zmiana lub zniknięcie
oczekującego wpisu powoduje pominięcie starego zdarzenia i komunikat w widoku.
