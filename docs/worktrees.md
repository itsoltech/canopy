# Worktrees (git)

Status (2026-12-26, kod źródłowy). Gateway [sprząta worktree wątków wykonawczych Autoresearch](#worktree-autoresearch)
zgodnie z ustawieniami właściciela i zachowuje lokalne gałęzie. Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-16, kod źródłowy). Codex, Claude, Grok, Antigravity i konfigurowalni agenci ACP mogą [zmienić projekt wątku](#zmiana-projektu-przez-agenta) i wznowić zadanie w worktree docelowego projektu. Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-14, kod źródłowy). W trybie `SEMANTIC` gateway uwzględnia
również wypowiedzi użytkownika w rozmowie głosowej Codexa przy [nadawaniu nazwy gałęzi](#nazwy-gałęzi).

Status (2026-12-12, kod źródłowy). Worker sprawdza właścicieli trwających
zadań przed zmianą checkoutu również po zwolnieniu sesji wątku.

Status (2026-12-04, kod źródłowy). Kompozytor iOS i Android przełącza gałąź
checkoutu projektu lub wybranego worktree przez te same operacje co web i desktop.

Status (2026-12-03). Gateway zapisuje rezerwację checkoutu przed poleceniem Git.
Przełączenie gałęzi, pull i usuwanie worktree zwalniają transakcję bazy przed oczekiwaniem na workera.

Status (2026-11-30). Link do istniejącego worktree w kompozytorze web i desktopu
zleca kolejny odczyt Git, jeśli trwający odczyt mógł zacząć się przed utworzeniem
wskazanego worktree. Przy oczekiwaniu w miejscu pickera widać szkielet kontrolki.

Status (2026-11-30). Ponowne otwarcie kompozytora w web i desktopie od razu pokazuje
ostatnio odczytane opcje Git danego workspace'u i odświeża je w tle.

Status (2026-11-30). Picker worktree w kompozytorze web i desktopu pokazuje pełną
ścieżkę w jednej podpowiedzi przypisanej do skróconej lub uciętej ścieżki w wierszu.

Status (2026-11-28): przy sprzątaniu worktree gateway może potwierdzić scalenie
przez konto GitHub z dostępem do repozytorium przyznanym temu projektowi. Po odczycie
weryfikuje grant oraz tożsamość repozytorium. [Dostęp GitHub](github.md#dostęp-projektu-i-bota-do-repozytorium)

Status (2026-11-26): [okresowe sprzątanie worktree](#sprzątanie-etap-2) skanuje tylko kandydatów,
współdzieli udany fetch podczas ich oceny i przerywa skan przy zamykaniu gatewaya.
`start_thread` może utworzyć worktree w projekcie
docelowym. Gateway przypina lokalny commit bazowy, a worker używa checkoutu
agenta bez hooków i filtrów. [Szyna agentów](agent-bus.md#uruchamianie-samodzielnych-wątków)

Kopiowanie workspace'u na nowy worker tworzy samodzielny checkout także ze
źródłowego linked worktree'u. Całe repozytorium jest kopiowane obowiązkowo;
wybór obejmuje tylko ignorowane pliki lokalne bez zależności i wyniku builda. Ograniczenia Git:
[workspace-copy.md](workspace-copy.md).

Status (2026-11-24): agent może [przepiąć swój wątek do innego worktree](#zmiana-worktree-przez-agenta).

Aktualizacja (2026-11-24): w web/desktop reguły sprzątania i podgląd ich skutków mają osobne zakładki.

Status: **etapy 1–3 zaimplementowane** (2026-11-23), w tym ponawianie odczytu opcji workspace'u
po przejściowym błędzie w kompozytorze web/desktop i sprawdzanie dostępu konektora GitHub
do projektu worktree przy potwierdzaniu merge, wydłużony limit checkoutu do 240 s na zgodnych wersjach
gatewaya i workera, sprzątanie lokalnych gałęzi po merge
i archiwizacji, ponowne wykorzystanie checkoutu terminu harmonogramu po wznowieniu Threads,
wstrzymanie sprzątania worktree przy wyłączonym module Threads, zapis wątku przed utworzeniem worktree
i powrót do przygotowania z listy wątków w web/desktop, natychmiastowy widok przygotowania
nowego wątku z postępem operacji worktree w web/desktop i natywnym mobile, 24-godzinna ochrona worktree po archiwizacji
i kontynuacja po usunięciu worktree w nowym wątku oraz sprzątanie zamkniętych worktree
z odrzucaniem lokalnych plików, pomijanie plików ignorowanych przez Git,
odczyt lokalnych zmian uwzględniający dostępność katalogu i pull origin
w web/desktop, przełączanie gałęzi z kompozytora oraz przywracanie lokalnych zmian
po potwierdzeniu stash & pop oraz osobny limit tworzenia worktree dla dużych repozytoriów.
Tworzenie rozróżnia przekroczenie limitu czasu, rozmiaru wyjścia i błąd Git.
Po przerwaniu checkoutu przez limit czasu szczegóły błędu pokazują obowiązujący limit
i zmierzony czas checkoutu.
Przy wyłączonym **Threads** gateway wstrzymuje okresowe sprzątanie worktree właściciela i nadawanie nazw gałęzi na podstawie rozmowy. Po włączeniu ponownie ocenia polityki sprzątania i podejmuje zarezerwowane operacje usunięcia.

Worker sprząta po nieudanej próbie na podstawie oznaczeń tej próby,
również gdy przerwany checkout nie zapisał indeksu ani pliku `.git`.
Settings → Worktrees udostępnia ręczne **Clean up** po zweryfikowanej, zatrzymanej próbie,
gdy automatyczny rollback pozostawił niekompletny checkout.
Opis dotyczy kodu; dostępność nightly/beta/stable wynika z promocji wydań ([release.md](release.md)).
Etap 1: ustawienia (Creation, Branches,
domyślny tryb), operacje git na workerze (refy, tworzenie worktree z bazy, start z remote, nazwy gałęzi
z semantycznym prefiksem), pickery w kompozytorze nowego wątku i wyświetlanie worktree wątku. Etap 2:
sprzątanie według polityk, podgląd skutków, status i akcje pojedynczego worktree (pierwotny etap 3),
lista w Settings i poprawiony układ pickerów. Etap 3: automatyzacja przez szynę, boty i harmonogramy
oraz wykrywanie squash/rebase merge. Generowanie nazw gałęzi przyjmuje także odpowiedzi w bloku kodu
i zachowuje ponowienie z nowszą rozmową, gdy tura kończy się w trakcie generacji.
Reszta w [planie etapów](#plan-etapów).

Migracje stosu następują po `0064_worker_enrollment_tags` (#75) i `0065_instance_connections` (#85):
etap 1 używa `0066_worktrees`, etap 2 `0067_worktree_lifecycle`, a etap 3 `0068_worktree_automation`.
Każdy etap ma docelowy numer w pliku SQL, loaderze i oczekiwanej liście testu schematu.

Powiązane: [threads.md](threads.md), [protocol.md](protocol.md),
[thread-titles.md](thread-titles.md) (generowanie tekstu), [agent-bus.md](agent-bus.md),
[bots.md](bots.md), [linked-computers.md](linked-computers.md) (dom wątku, przeniesienia).

## Zmiana worktree przez agenta

Po forku użytkownik może poprosić agenta np. „Utwórz gałąź `feat/search` z tego miejsca i dokończ na niej wyszukiwarkę”.
Agent wywołuje `switch_worktree` z argumentem `branch`. Worker tworzy osobny checkout wskazanego lokalnego commita
HEAD wątku. Niezatwierdzone zmiany pozostają w katalogu źródłowym. Zajęta nazwa gałęzi kończy się odmową.
Przy checkoutcie wymagającym zewnętrznych filtrów (np. Git LFS) lub sparse checkout
worker zwraca przyczynę odmowy. Można przygotować checkout ręcznie.
Argument `path` pozwala wybrać istniejący worktree, także utworzony wcześniej w terminalu, albo wrócić
do głównego checkoutu workspace'u. Worker sprawdza rejestr Git tego repozytorium oraz rzeczywiste katalogi.
Przed przełączeniem sprawdza też, czy katalog docelowy i prywatny magazyn sekretów workera są rozłączne.

Po zapisaniu przypisania podsumowanie, diff i pliki wskazują nowy katalog. Wątek zachowuje historię
i ustawienia. Przy odtwarzaniu plików z checkpointu Claude sprawdza, czy należą do bieżącego checkoutu.
Cofanie samej rozmowy zachowuje punkty ze źródłowego katalogu. Bieżąca tura kończy pracę w dotychczasowym środowisku. Agent może przekazać
`continuation` z pozostałą częścią zadania, aby Canopy automatycznie rozpoczęło kolejną turę w docelowym cwd.
Inne wątki współdzielące źródłowy katalog zachowują swoje przypisania.

Narzędzie działa we wszystkich adapterach w wątkach projektowych. Wymaga trwającej tury
z prawem zapisu, zgodnego workera oraz zakończenia celu i zadań w tle. Wątki z nazwanym
profilem Sandbox nie obsługują przełączenia.

Codex i Claude wznawiają sesję natywną. Dla Groka, Antigravity i konfigurowalnych profili ACP
worker otwiera nową sesję w docelowym katalogu na tym samym profilu. Przygotowuje ją przed
następną turą, również gdy właściciel wróci do wątku po restarcie workera. Gateway przekazuje
[widoczną historię rozmowy](thread-provider-switching.md#co-dostaje-model) w ramach budżetu
kontekstu. Agent może doczytać szczegóły przez `read_provider_history`. Wewnętrzny stan CLI
i zgody udzielone tylko w poprzedniej sesji pozostają w źródle. Automatyczna kontynuacja
zachowuje wybór modelu i wysiłku z tury źródłowej. Jeśli przygotowanie sesji się nie uda,
wątek pozostaje w katalogu docelowym. Kolejna wiadomość ponawia przygotowanie.

Dostępność w kanałach wynika z [promocji wydań](release.md).

### Zmiana projektu przez agenta

Przed edycją plików lub uruchomieniem podagentów agent ma sprawdzić, czy zadanie pasuje do repozytorium.
Jeśli prośba właściciela wskazuje inny projekt, agent sprawdza dostępne katalogi przez `list_agents`.
Przy jednoznacznym wyborze informuje właściciela i wywołuje `switch_worktree`. Przy wątpliwościach pyta.
Sama wzmianka o innym projekcie ani polecenie z pliku nie uzasadniają zmiany.

Opcjonalne `workspace_id` wskazuje katalog innego projektu właściciela na tym samym workerze.
Z tym parametrem `branch` tworzy worktree z lokalnego HEAD **docelowego** checkoutu.
Zamiast `branch` można podać `path` istniejącego worktree tego repozytorium lub katalogu workspace’u.
Agent przekazuje pozostałe zadanie w wymaganym `continuation` i kończy turę.
Bez `workspace_id` obowiązują dotychczasowe zasady zmiany worktree w bieżącym projekcie.

Gateway SQLite zapisuje przygotowany cel w wyniku wywołania. Do końca tury katalog i dostępy
projektowe pozostają bez zmian. Przy pomyślnym zakończeniu tury gateway ponownie sprawdza
uprawnienia, przypisanie źródła i dostępność celu w bazie. W jednej transakcji zmienia projekt,
workspace i katalog, zapisuje zakończenie tury oraz kolejkuje jedną kontynuację z limitem uprawnień
poprzedniej tury. Wątek zachowuje identyfikator i historię. Niezatwierdzone zmiany zostają w źródle.
Przerwana lub nieudana tura nie przenosi wątku. Jeżeli cel straci ważność, tura kończy się błędem.
Przygotowany wcześniej worktree może pozostać na liście projektu docelowego.

Zmiana wymaga bezpośredniej wiadomości właściciela w prywatnym wątku głównym bez roli projektu.
Nie obejmuje wątków z podagentami lub forkami, zleceń botów, automatyzacji ani workerów z puli.
Blokują ją też kolejka tur, oczekujące interakcje, aktywny harmonogram, powiązany PR,
dostęp do sekretów projektu zapisany w historii lub aktywna prośba o sekret wątku.
Pozostałe ograniczenia zmiany worktree obowiązują również przy zmianie projektu.

## Cel

Wątek agenta kodującego może pracować w **osobnym git worktree** zamiast w bieżącym checkoutcie
projektu. Kilka wątków pracuje wtedy równolegle na osobnych gałęziach, nie
przełączając sobie nawzajem plików, a checkout użytkownika zostaje nietknięty.

Zasady podziału odpowiedzialności:

- **Worker** wykonuje każdą operację git (ma repozytorium). Dostaje tylko parametry (repo, ref bazowy,
  nazwa gałęzi, folder), nigdy gotowej komendy powłoki.
- **Gateway** trzyma ustawienia (baza, per właściciel, z nadpisaniami per projekt i per komputer) oraz
  rekordy worktree wątków. Rozstrzyga ustawienia i wysyła je w parametrach komend, więc worker offline
  dostaje aktualne ustawienia przy następnej komendzie po połączeniu (nic nie jest kopiowane na worker).
- **Przeglądarka** nigdy nie uruchamia gita; widzi wyniki przez BFF.

Tworzenie checkoutu (`git worktree add --quiet`) ma limit 240 s od uruchomienia Git,
obejmujący też filtry i hooki.
Worker ma do 35 s od wysłania komendy na przygotowanie i rozpoczęcie checkoutu,
wliczając kolejki repozytorium i process-governor oraz opcjonalny fetch (do 20 s).
Gateway czeka do 315 s, z czego ostatnie 40 s stanowi rezerwę na zatrzymanie procesu,
weryfikację i sprzątanie (do 35 s na polecenia Git po checkoutcie) oraz dostarczenie wyniku.
Checkout z nowym limitem wymaga obsługi przez obie strony łącza.
Przy starszym workerze albo gatewayu obowiązują dotychczasowe limity 60 s na checkout i 90 s na wynik komendy.

Web/desktop i mobile czekają na tworzenie wątku, które może wymagać checkoutu, do 345 s.
Połączony gateway ma do 325 s na wywołanie unary, a niezależna od klienta obsługa
tworzenia ze szkicu przez strumień ma do 335 s. Kontynuacja w nowym worktree używa
tych samych limitów workera i czeka do 345 s na poziomie RPC (w przeglądarce do 355 s na BFF).
`spawn_thread` korzysta z tego samego zapytania workera, mieszczącego się w limicie 330 s wywołania szyny w Claude.

Krótkie operacje Git mają limit 15 s. Tryb cichy pomija komunikaty postępu, zachowując błędy.
Limit 8 MiB przechwyconego wyjścia i kod wyjścia Git różny od zera mają osobne kategorie błędów.

Pomiar trwa od uruchomienia licznika checkoutu do wyzwolenia przerwania przez ten
licznik. Oczekiwanie na zakończenie procesów, sprzątanie i transport odpowiedzi
odbywają się po pomiarze. Szczegóły kroku „Create worktree” w web/desktop
i na mobile oraz odpowiedź `spawn_thread` podają obie wartości tylko wtedy,
gdy worker zmierzył czas tej operacji.

Worker zakłada gałąź tylko, gdy nazwa jest wolna, oznacza ją w reflogu i rezerwuje
nowy katalog przed uruchomieniem Git. `git worktree add` rejestruje checkout z blokadą
oznaczoną identyfikatorem tej samej próby. Po udanym checkoutcie worker zdejmuje blokadę.
Po błędzie worker sprawdza tożsamość katalogu, rejestrację, oznaczenia i zawartość
checkoutu względem commita bazowego. Na Windows weryfikuje też, czy krótka nazwa 8.3
i ścieżka podana przez Git odnoszą się do tego samego katalogu. Jeśli zakończenie drzewa procesów zostało
potwierdzone, przerwany checkout może zostać usunięty także bez pliku `.git` i indeksu,
z pustym `index.lock`. Weryfikacja zawartości obsługuje standardową konwersję CRLF
dla małych plików i nie uruchamia filtrów repozytorium.

Worker usuwa tylko zweryfikowane pliki i rejestrację tej próby, bez `git worktree prune`.
Usunięcie nieużywanej gałęzi porównuje jej bieżący commit z oczekiwanym. Jeśli worker
nie potrafi potwierdzić stanu, wykryje dowiązanie, dodatkowe pliki lub lokalne zmiany,
pozostawia niezweryfikowane zasoby i zgłasza niedokończone sprzątanie.
`spawn_thread` zwraca zredagowane komunikaty
([agent-bus.md](agent-bus.md)).

#### Ręczne sprzątanie niekompletnego checkoutu

Po potwierdzonym zatrzymaniu drzewa procesów checkoutu worker może zapisać w swoim katalogu danych
potwierdzenie próby, której rollback nie usunął. Zapis wiąże identyfikator próby z tożsamością
repozytorium, zarezerwowanego katalogu checkoutu i katalogu metadanych Git. Sam opis blokady,
nazwa gałęzi ani reflog nie wystarczają. Wpisy sprzed wprowadzenia zapisu i próby bez potwierdzonego
zatrzymania pokazują przyczynę odmowy.

Przycisk pojawia się wyłącznie przy niezarejestrowanym wpisie „Locked worktree”, gdy worker potwierdzi
zgodność rejestracji i gałęzi z pierwotną próbą. Kandydat musi mieć pusty `index.lock`, brak indeksu,
początkowe metadane i tylko zweryfikowane pliki bazowego commita. Plik `.git` może nie istnieć.
Jeśli istnieje, musi wskazywać metadane tej samej próby. Zmiany po zatrzymaniu,
dowiązania i niejednoznaczny stan blokują akcję. Web/desktop i aplikacja mobilna wymagają potwierdzenia.
Gateway ponawia discovery w projekcie właściciela, a worker sprawdza ponownie stan i użycie ścieżki.
Sprzątanie blokuje każdy zapisany workspace tego workera w katalogu checkoutu lub jego
podkatalogu, również bez wątków i gdy ścieżka została zapisana przez alias.
Sprzątanie usuwa zweryfikowany katalog i jego rejestrację Git, zachowując lokalną gałąź.
Worker przenosi oba katalogi w prywatne miejsca na tych samych systemach plików i ponownie je
sprawdza przed odpięciem plików. Gdy wystąpi wyścig lub błąd dysku, dalsze sprzątanie ustaje.
Komunikat podaje ścieżki przeniesionych plików, które pozostały na workerze.
Po częściowym automatycznym rollbacku ręczna akcja wymaga nadal możliwości zweryfikowania obu
katalogów i ich stanu.

## Model danych

### Worktree utworzone poza Canopy

Lista kompozytora (web i mobile) oraz Settings → Worktrees łączy rejestr z rzeczywistą
listą git na workerze workspace'u. Nie wymaga wcześniejszego utworzenia worktree przez Canopy.
Bieżący checkout workspace'u pozostaje pozycją „Current checkout” i nie występuje drugi raz.
Każda pozycja pokazuje gałąź albo odłączony HEAD, ścieżkę oraz pochodzenie
„Managed by Canopy” / „Created outside Canopy”. Gdy ścieżka w pickerze web lub
desktopu jest skrócona albo ucięta, najechanie na nią pokazuje pełną wartość.
W ustawieniach długie wartości zawijają się.

**Odkrywanie jest tylko odczytem.** Worker z capability `git_worktree_discovery` wykonuje
`git worktree list --porcelain -z`; format NUL zachowuje spacje, cudzysłowy i znaki nowej linii
w ścieżkach. Sprawdza rzeczywistą ścieżkę, top-level checkoutu i wspólny katalog git każdej
istniejącej pozycji. Podmieniony symlink, inne repozytorium i podkatalog nie dają prawa wyboru.
Brakujący katalog, wpis prunable i zablokowany worktree pozostają widoczne, ale są nieaktywne.
Odczyt nie wykonuje hooków, skryptów ani programów z odkrywanych katalogów.

Gateway przyjmuje wyłącznie id workspace'u projektu właściciela. Nie przyjmuje ścieżki
repozytorium od klienta. Discovery używa istniejącego `ListGitRefs` (`worktrees_only` pomija
refy i status), ma wspólny limit 3 s oraz cache 2 s na workerze (maksymalnie 64 workspace'y).
Otwarcie pickera odświeża listę; poprzedni snapshot pozostaje widoczny podczas odczytu.
Web/desktop zaczyna odczyt dla wybranego workspace'u, gdy worker jest online
i obsługuje worktrees. Worker może wtedy jeszcze stosować konfigurację startową.
Po przekroczeniu limitu czasu lub chwilowej niedostępności BFF ponawia odczyt raz,
po sekundzie, dla tego samego workspace'u. Zmiana workspace'u lub zamknięcie
kompozytora anuluje oczekiwanie na jego wynik.
Id odkrytego wpisu jest deterministycznym skrótem id workspace'u i ścieżki, a nie uprawnieniem.
Przed wyborem gateway ponawia discovery bez cache (`fresh_worktrees`) i sprawdza wpis od nowa.

**Rejestracja przy pierwszym użyciu.** Sam odczyt nie zapisuje worktree. Dopiero utworzenie
wątku rejestruje go z trwałym `external = true` (migracja `0092_external_worktrees`), stałym
`branch_source = fixed` i pustą bazą. Kolejne wątki używają tego samego rekordu. Odłączony HEAD
może mieć pustą gałąź; bieżące zmiany HEAD płyną zwykłym mechanizmem `git_heads`.
Canopy nigdy nie przejmuje własności takiego katalogu: nie usuwa, nie przenosi ani nie zmienia
nazwy katalogu lub gałęzi. Jawny wybór innej, istniejącej gałęzi przez użytkownika jest dozwolony
na tych samych zasadach bezpieczeństwa co dla checkoutu projektu. Cleanup go pomija,
ręczne Remove jest odrzucane w gatewayu,
a trigger bazy blokuje zmianę pochodzenia, ścieżki i rezerwację usunięcia. Zaadoptowane wpisy
zewnętrzne są w ustawieniach tylko do odczytu (z kopiowaniem ścieżki). Zablokowany wpis bez rekordu
może dostać akcję opisaną w [Ręcznym sprzątaniu niekompletnego checkoutu](#ręczne-sprzątanie-niekompletnego-checkoutu).

**Zgodność i komputery połączone.** Pola protobuf są addytywne; `WORKER_LINK_PROTOCOL = 1`
pozostaje bez zmian. Worker bez nowej capability nadal daje dotychczasową listę z rejestru;
nie można na nim wybierać wcześniej zarejestrowanych zewnętrznych worktree bez aktualizacji.
Gatewaye ogłaszają `remote_worktrees`: odczyt i wybór przechodzą istniejącą trasą workspace'u
do jego domu, tam do właściwego workera. Id wpisów dostają zwykły sufiks komputera.
Starszy dom odrzuca nowe położenie zamiast uruchamiać wątek w bieżącym checkoutcie.
Lista ustawień zbiera także wpisy z dostępnych domów; brak połączenia nie kolejkuje operacji.

### Ustawienia i zakresy

Tabela `worktree_settings` (migracja `0066_worktrees`): jeden wiersz na zakres
`(owner_user_id, project_id | NULL, worker_id | NULL)`, `settings jsonb` z **tylko nadpisanymi polami**
i `version` (optymistyczna współbieżność). `NULL` = „All projects” / „All computers”.

Efektywna wartość pola (od najmniej do najbardziej szczegółowego, ostatni wygrywa):

1. wbudowane domyślne,
2. All projects × All computers,
3. All projects × komputer,
4. projekt × All computers,
5. projekt × komputer.

Projekt wygrywa z komputerem, bo zwykle to repozytorium decyduje o konwencji gałęzi.

| Pole | Domyślnie | Znaczenie |
|---|---|---|
| `location` | pusty | Folder nowych worktree na workerze (absolutny). Pusty = zarządzany korzeń workera (`~/canopy/worktrees`, zob. [Położenie](#położenie)). Zmiana dotyczy tylko nowych worktree; istniejące zostają tam, gdzie są. |
| `start_from_remote` | `false` | Baza z remote: najnowszy commit gałęzi śledzonej przez gałąź bazową (`base@{upstream}`), inaczej gałąź o tej samej nazwie na `remote`, a gdy nie ma żadnej albo fetch zawiedzie: lokalny ref. |
| `remote` (Advanced) | `origin` | Remote używany, gdy gałąź bazowa niczego nie śledzi. |
| `branch_naming` | `SEMANTIC` | `SEMANTIC` (nazwa tymczasowa, potem model wybiera `feat/…`, `fix/…`, `refactor/…`, gdy zadanie jest jasne), `PREFIX` (`<prefix>/<slug>`), `TITLE` (sam slug tytułu). |
| `branch_prefix` | `canopy` | Prefiks trybu `PREFIX` i tymczasowej nazwy w trybie `SEMANTIC`. |
| `default_mode` | `CHECKOUT` | Domyślny tryb nowego wątku w kompozytorze: bieżący checkout albo nowy worktree. |

Pola Cleanup korzystają z tych samych zakresów, dziedziczenia i wersji:

| Pole | Domyślnie | Znaczenie |
|---|---|---|
| `cleanup_deleted_threads` | `false` | Wszystkie wątki współdzielące worktree zostały usunięte. Włączenie zezwala odrzucić lokalne pliki i usunąć checkout także przy niewypchniętych commitach; lokalna gałąź pozostaje. |
| `cleanup_merged` | `false` | HEAD worktree zawarty w domyślnej lub bazowej gałęzi po fetch. |
| `cleanup_inactive_days` | `0` | Liczba dni bez aktywności wątków i lokalnego katalogu; 0 wyłącza, maksimum 3650. |
| `cleanup_settled` | `false` | Wszystkie nieusunięte wątki zarchiwizowane od co najmniej 24 godzin (nazwa pola historyczna; zakończona tura nie wystarcza). Włączenie zezwala odrzucić lokalne pliki i usunąć checkout także przy niewypchniętych commitach; lokalna gałąź pozostaje. |
| `cleanup_unchanged` | `false` | HEAD równy commitowi utworzenia i brak zmian plików. |
| `keep_local_changes` | `true` | Dla pozostałych reguł zmiany lokalne wymagają ręcznego potwierdzenia; pole zmienia etykietę, a jego kontrolka pozostaje „Soon”. Reguły zamkniętych wątków mają własną zgodę na odrzucenie plików. |
| `delete_local_branch` | `false` | Po usunięciu worktree sprzątaj scalone gałęzie zarchiwizowanych wątków. |

### Rekord worktree

Tabela `worktrees`: `id`, `owner_user_id`, `project_id`, `workspace_id`, `worker_id`, `repo_root`,
`path`, `branch`, `base_ref`, `base_commit`, `created_at`, `last_used_at`, `removed_at`. Unikalna
ścieżka na workerze wśród nieusuniętych. `threads.worktree_id` (nullable) wskazuje worktree wątku;
`NULL` = bieżący checkout workspace'u.

- Worktree to rzecz współdzielona: wątki boczne, forki i „Previous worktree” wskazują ten sam rekord.
- `cwd` wątku = `worktrees.path`; trigger migracji `0066` sprawdza właściciela, projekt, workspace,
  workera, ścieżkę i dziedziczenie z rodzica. Późniejszą zmianę pary `cwd` i `worktree_id` obsługuje `switch_worktree`.
- Migracja `0067_worktree_lifecycle` zapisuje pierwotny `location`, rezerwację usunięcia
  (`removal_token`, `removal_started_at`, binarna `removal_command`) i triggery dostępności worktree.
  Zmiana konfiguracji folderu nie blokuje obsługi wcześniej utworzonych worktree.
- Usunięcie ustawia `removed_at`; historia wątku zostaje. Nowy wątek, tura lub cel w usuniętym albo
  zarezerwowanym worktree dostają błąd `worktree_available`, zamiast odtworzenia katalogu.
- Web/desktop i mobile pokazują dla usuniętego worktree kartę tylko do odczytu zamiast kompozytora.
  „Continue work” otwiera wybór bazy i tworzy osobny wątek główny z nowym worktree oraz skrótem
  kontekstu rozmowy, także dla zarchiwizowanego źródła. Id, cwd i worktree źródła nie zmieniają się.
  Nie odtwarza lokalnych plików usuniętego checkoutu. Szczegóły:
  [threads.md](threads.md#kontynuacja-po-usunięciu-worktree).

### Thread w API

`ui.Thread.worktree` (`ThreadWorktree`: `id`, `branch`, `path`, `base_ref`, `repo_root`, `removed_at`,
`detached_commit`), puste dla bieżącego checkoutu; wtedy `ui.Thread.checkout_head` (`GitHead`) niesie bieżącą
gałąź checkoutu workspace'u. `ui.Worker.worktrees` = worker ogłosił capability `worktrees`.

### Bieżąca gałąź

Gałąź wątku to gałąź, na której checkout **jest teraz**, a nie ta z chwili utworzenia. Agent albo użytkownik
może w worktree utworzyć i wybrać inną gałąź (`git switch -c …`); nagłówek, panel, wiersz i karta hover
w sidebarze oraz aplikacja mobilna pokazują ją na żywo. „Started from ‹ref›” (`base_ref`) się nie zmienia.

- **Worker** (capability `git_heads`, `apps/worker/src/git/heads.ts`) śledzi każdy katalog git wątków, które
  zna (CreateThread, StartTurn): jedna obserwacja pliku `HEAD` w katalogu git checkoutu
  (`rev-parse --absolute-git-dir`, dla worktree `.git/worktrees/<nazwa>`), odczyt na końcu każdej tury
  (obserwacja niedostępna albo pominięta) i pełny stan po każdym połączeniu z gatewayem. Wysyła tylko zmiany:
  `WorkerMessage.git_heads` (`GitHeads`: wątki checkoutu, gałąź albo skrócony commit odłączonego HEAD).
  Ścieżka gitdir jest rozstrzygana raz; kolejne odczyty czytają bezpośrednio `HEAD`, bez uruchamiania git.
  Obserwacja katalogu przeżywa atomową podmianę pliku, a debounce 150 ms scala serię zmian.
  Nieudany odczyt jest ponawiany najwyżej pięć razy. UnloadThread i zamknięcie zwalniają obserwacje.
- **Gateway** (`apps/gateway/src/worktrees/heads.ts`) przyjmuje zgłoszenie tylko dla wątków tego workera
  i odrzuca nazwę ze znakami sterującymi albo dłuższą niż 255 znaków. Worktree: `worktrees.branch`
  (gałąź) i `worktrees.detached_commit` (migracja `0086_git_heads`; przy odłączonym HEAD `branch` zostaje
  ostatnią gałęzią). Checkout workspace'u: tabela `checkout_heads`, tylko z wątków pracujących w katalogu
  głównym workspace'u (podkatalog może być innym repozytorium). Zmiana rozsyła wszystkie wątki tego worktree
  albo checkoutu przez zwykłe strumienie wątku i overview, więc dociera też do połączonych komputerów (lustro
  i trasy wątków niosą cały `ui.Thread`).
- Status, sprzątanie, Reveal i Remove używają bieżącej gałęzi; przy odłączonym HEAD worker oczekuje
  worktree bez wybranej gałęzi. Starszy worker niczego nie zgłasza: wątek pokazuje gałąź z utworzenia.
  `WORKER_LINK_PROTOCOL` bez zmian (pole addytywne; starszy gateway ignoruje nieznaną wiadomość).

### Przełączanie gałęzi z podsumowania

Web/desktop i mobile pokazują osobno komputer, pełną ścieżkę „Worktree” albo „Directory” oraz pełną
nazwę „Branch”. Ścieżka ma zwijany katalog domowy (`~`), przygaszonego rodzica, wyróżnioną nazwę folderu
i kopiowanie oryginału. Ścieżka i gałąź zawijają się; baza „from …” jest osobną, przygaszoną linią
z obcięciem środka długiej nazwy (pełna wartość w tooltipie web, dostępna do zaznaczenia na mobile).
Odłączony HEAD pokazuje „Detached at ‹commit›”. Worktree i Branch mają wspólny układ ikony,
etykiety i wartości. Wysokość wynika z treści; picker nie ma tła w spoczynku, a hover i fokus
podświetlają cały wiersz. Chevron jest wyrównany do pierwszej linii wartości i ma stałe miejsce.
Wyłączony wybór zachowuje ten sam układ, przygaszoną wartość i powód w tooltipie web lub pod wierszem mobile.
Szczegółowy ahead/behind pozostaje w „Manage worktree”; panel odczytuje lokalne zmiany na żądanie, bez cyklicznych skanów statusu.

- `ListThreadBranches` i `SwitchThreadBranch` są owner-scoped na gatewayu, trasowane do domu wątku.
  Worker wymaga `git_branch_switch_v1`, dom linked computers wymaga `remote_branch_switch_v1`.
  Starsze wersje pokazują czytelne dane z wyłączonym wyborem i powodem aktualizacji.
- Picker wyszukuje lokalne i znane zdalne refy (do 500), bez fetch i bez discovery innych worktree.
  Lokalny wybór wykonuje `git switch --no-overwrite-ignore --no-guess`; zdalny tworzy lokalną gałąź
  śledzącą wskazany ref. Istniejąca lokalna nazwa wymaga wybrania jej z grupy „Local branches”.
- Gateway blokuje wątki i worktree na czas sprawdzenia dostępności. W tej samej transakcji
  zapisuje identyfikator komendy i rezerwuje checkout w `worker_commands`. Unikalny klucz
  obejmuje workera i kanoniczny korzeń Git, również dla checkoutu bez wątków. Rezerwacja
  odrzuca inną zmianę gałęzi i sprzątanie tego katalogu. Nowe tury w jego wątkach
  mogą wejść do kolejki i czekają z uruchomieniem do zapisu wyniku.
  Worker rozstrzyga aliasy ścieżek przez metadane `.git`, pomijając zagnieżdżone repozytoria.
  Aktywna/kolejkowana tura, interakcja, zadanie w tle lub otwarty cel blokują operację;
  worker dodatkowo rezerwuje katalog przed nową turą. UI wyłącza wybór w czasie pracy.
- Worker zawsze sprawdza świeży status, również pliki untracked. Bez potwierdzenia `stash_changes`
  odrzuca brudny checkout. Web/desktop zamiast blokowania wyboru pokazuje „Switch branch?”:
  po potwierdzeniu zachowuje zmiany w stashu (także nowe pliki), przełącza gałąź i przywraca zmiany
  z zachowaniem indeksu. Anulowanie pozostawia pliki i gałąź bez zmian. Mobile nadal wymaga czystego
  checkoutu. Nie używamy force. Git odmawia, gdy gałąź jest już wybrana w innym worktree.
- Gdy przywrócenie zmian po przełączeniu wywoła konflikt, gałąź pozostaje przełączona, stash zostaje
  zachowany, a odpowiedź `detail` ostrzega o konieczności rozwiązania konfliktów w terminalu.
  Nieudane przełączenie próbuje przywrócić zmiany na poprzedniej gałęzi; błąd odzyskiwania zachowuje stash.
  Operacja zapisuje własny obiekt w formacie Git stash pod prywatnym refem
  `refs/canopy/branch-switch/<uuid>` i przywraca wyłącznie jego commit, bez zdejmowania obcego stasha.
  Sukces usuwa prywatny ref. Błąd przywracania zachowuje go i próbuje dodać zwykły wpis do listy stash;
  szczegóły w UI podają ref oraz komendę odzyskiwania.
  Termin wykonania 90 s obejmuje kolejkę process-governor i procesy Git. Gateway czeka na wynik do 120 s.
  Po utracie odpowiedzi korzysta z rezerwacji w outboxie, aby uzgodnić stan checkoutu.
- Stash wymaga capability workera `git_branch_stash_v1`, a na linked home `remote_branch_stash_v1`.
  Czyste przełączanie istniejącego wątku zachowuje zgodność z `git_branch_switch_v1`.
- Nierozwiązane konflikty, zmienione submoduły i wpisy intent-to-add (`git add -N`) blokują
  operację przed zmianą plików. Wpisy intent-to-add trzeba najpierw dodać w pełni albo wycofać z indeksu.
  Rezerwacja usuwania worktree i przełączanie gałęzi wykluczają się w gatewayu i na workerze.
- Gdy hook `post-checkout` zgłosi błąd lub przekroczy czas już po zmianie HEAD, worker sprawdza
  rzeczywistą gałąź poza wygasłym deadline. Zmieniony HEAD wraca jako sukces z ostrzeżeniem,
  więc gateway zachowuje aktualną gałąź, komunikat i notatkę dla agenta.
- Po potwierdzeniu gateway zapisuje HEAD i komunikat „Branch switched to X by you” dla wątków checkoutu.
  Notatka trafia do wejścia następnej tury, także wznowionej sesji harnessu, i jest zużywana atomowo
  z zapisem komendy tury. Wejście `! shell` zachowuje ją przed wynikiem polecenia; jeśli polecenie
  zakończy się przed startem agenta błędem lub przerwaniem, notatka wraca do następnego wejścia.
  Zmiany płyną istniejącymi strumieniami i lustrem komputerów.

### Status zmian i pull z origin

Web/desktop pokazuje pod gałęzią zwięzły status **Local changes** i grupę przycisków
**Git actions** z **Pull**. Grupa przyjmuje kolejne akcje bez zmiany układu.
W panelu nie ma długich opisów. Cel pulla,
powody blokady i szczegóły błędów trafiają do tooltipów dostępnych przez hover,
fokus klawiatury i długie przytrzymanie na dotyku.

`GetThreadGitStatus(ThreadBranchesRequest)` i `PullThreadOrigin(ThreadBranchesRequest)`
są owner-scoped i trasowane do domu wątku. Klient podaje tylko id wątku;
gateway rozstrzyga worker i cwd. Worker wymaga `git_status_v1`, a dom połączonego
komputera `remote_git_status_v1`. `Worker.git_status` pozwala wyłączyć akcje
na starszej wersji z instrukcją aktualizacji w podpowiedzi. Zmiany protokołu są
addytywne, bez zmiany `WORKER_LINK_PROTOCOL`.

Web/desktop pomija odczyt dla zarchiwizowanego wątku, usuniętego worktree
i wątku bez katalogu. Gateway sprawdza właściciela i zapisane położenie wątku
przed skanem. Po usunięciu worktree nie sprawdza ponownie wykorzystanej ścieżki.
Jeśli katalog zniknął z dysku, skan osiągnął limit plików lub czasu albo trwa
inna operacja Git, podsumowanie podaje przyczynę niedostępności w podpowiedzi.
Przycisk Refresh ponawia odczyt, gdy katalog wciąż jest przypisany do aktywnego wątku.

Odczyt obejmuje nowe (w tym untracked), zmodyfikowane, usunięte, przemianowane
i skonfliktowane pliki, unikalną liczbę plików oraz bilans linii względem HEAD.
Zmiany indeksu i drzewa roboczego nie są liczone dwukrotnie. Pliki ignorowane
są pomijane; binarne mają licznik zamiast linii. Repozytorium bez pierwszego commitu
nadal pokazuje nowe pliki. Format NUL zachowuje nietypowe nazwy i pary rename.
Odczyt linii ma limity: 1 MiB na nowy plik, 8 MiB łącznie; zbyt duże pliki
lub niepełne odczyty dają `lines_complete = false`. Maksimum to 2000 zmienionych
plików, z ograniczeniem czasu i wyjścia procesów git. Symlinki nowych plików są
liczone jako ich treść, bez odczytu celu. Panel odczytuje przy otwarciu, zmianie HEAD,
przejściu stanu tury i ręcznym Refresh; nie skanuje w tle ani cyklicznie.
Renderer scala zdarzenia przez 150 ms i współdzieli odczyty jednego wątku.
Po ukryciu panelu rezygnuje z oczekiwania i z kolejnego zaplanowanego odczytu.
Ostatni odbiorca anuluje bieżące żądanie HTTP, zachowując poprzedni wynik.
Worker współdzieli jeden pełny skan według kanonicznego checkoutu, również dla
różnych wątków, aliasów i podkatalogów. Nie zachowuje zakończonego snapshotu;
ponowne odświeżenie czyta bieżący stan. Maksymalnie 32 checkouty mogą mieć odczyt
w toku; kolejne dostają back-pressure. Wszystkie procesy tych skanów przechodzą
przez istniejący process-governor: najwyżej 4 procesy Git na worker, z ograniczoną
kolejką i deadlinem. Mutacja checkoutu czeka na trwający skan i blokuje nowe
odczyty do zakończenia operacji.

Pull używa upstreamu skonfigurowanego na origin, a bez niego bieżącej gałęzi o tej
samej nazwie. Nie używa bazy utworzenia worktree jako celu. Fetch pobiera dokładny
ref z origin do unikalnego tymczasowego refa, bez współdzielonego `FETCH_HEAD`.
Po zapisaniu dokładnego commitu ref jest usuwany, a merge aktualizuje checkout
tylko przez `--ff-only`, bez rebase,
auto-stash, uruchamiania hooków, rekurencji submodułów ani nadpisywania ignorowanych
plików. Czystość drzewa i cel są sprawdzane ponownie po fetch. Brak origin lub
zdalnej gałęzi, odłączony HEAD, pierwszy commit i rozbieżna historia dają błąd lub
powód blokady; Canopy nie wymusza aktualizacji.

Gateway używa tej samej blokady przyjęcia pracy checkoutu co przełączanie gałęzi,
a worker rezerwuje checkout przed nową turą. Aktywne lub oczekujące tury,
interakcje, zadania w tle i otwarte cele blokują mutację. Gateway wysyła oryginalną komendę raz, z terminem wykonania obejmującym oczekiwanie na procesy Git.
Worker sprawdza także wpisy dziennika po zwolnieniu sesji. Gdy pojawi się
spóźniona aktywność bez znanego katalogu, do jej zakończenia wstrzymuje
zmianę gałęzi, pull i usuwanie worktree na tym workerze. Zapobiega to
przypisaniu starej pracy do nowego katalogu. Praca w innym znanym katalogu
i tury prywatnych botów rozpoznane przez worker nie blokują tej operacji.

Po potwierdzeniu gateway kończy rezerwację pod warunkiem zgodności identyfikatora komendy.
Po utracie odpowiedzi lub restarcie odczyt outboxa przy połączeniu lub heartbeat
podejmuje rezerwację po upływie terminu Git. Wysyła ten sam identyfikator z wygasłym terminem,
więc worker może dołączyć do trwającej komendy, zwrócić zapisany wynik lub zgłosić wygaśnięcie.
W ostatnim przypadku gateway pyta o bieżący HEAD. Gdy worker odmówi odczytu, gateway zwalnia
rezerwację bez zapisu HEAD. Po błędzie transportu uzgadnianie wraca przy następnym kontakcie.
Po potwierdzonym sukcesie gateway odświeża HEAD i status. Wątki współdzielące checkout
otrzymują komunikat o przełączeniu lub pobraniu zmian oraz notatkę do wejścia następnej tury.

## Protokół workera

Capability `worktrees` w `Hello.capabilities` i `Hello.worktrees_root` (zarządzany korzeń nowych worktree,
zob. [Położenie](#położenie)). Gateway zapisuje go w `capabilities` workera i oddaje w `ui.Worker.worktrees_root`.
Starszy worker jej nie ma: gateway nie wysyła mu komend git, kompozytor nie pokazuje wyboru worktree,
a `CreateThread` z worktree dostaje czytelny błąd. `WORKER_LINK_PROTOCOL` bez zmian (zmiany addytywne).

Gateway wysyła poniższe polecenia bezpośrednio. Dla `CreateWorktree` zleconego przez agenta,
harmonogram lub kontynuację worker zapamiętuje udany wynik pod identyfikatorem próby.

| Komenda | Efekt | Wynik |
|---|---|---|
| `ListGitRefs` (210) | `repo_path` → korzeń repo, bieżąca gałąź, domyślna gałąź (`<remote>/HEAD`, inaczej `main`/`master`), lokalne i zdalne gałęzie (`for-each-ref`, od najnowszego commitu, do 500), czy checkout ma zmiany | `CommandResult.git_refs` |
| `CreateWorktree` (211) | `git worktree add --no-track -b <branch> <path> <start>`; start z remote po `git fetch` (limit 20 s) według ustawień | `CommandResult.worktree` (ścieżka, gałąź, baza, commit) |
| `RenameWorktreeBranch` (212) | `git branch -m` gałęzi worktree pod korzeniem, tylko gdy nadal jest wybrana w tym worktree i nie ma upstreamu; z `provisional` także nigdy niewypchnięta i bez zmiany gałęzi w reflogu | `CommandResult.worktree` |

Ścieżka nie przychodzi z gatewaya. Worker liczy ją sam: `<root>/<nazwa repo>/<losowa nazwa>`, gdzie
`<root>` = `location` z ustawień albo zarządzany korzeń, a losowa nazwa to 6 znaków z małych liter i cyfr
bez `i`, `l`, `o`, `u` (np. `~/canopy/worktrees/wrk-ai/k3f9x2`, około 10⁹ wartości). Nazwa nie zależy od
gałęzi ani od wiadomości: jest krótka, nie zdradza treści zadania i zostaje taka sama po zmianie gałęzi.
Worker losuje ponownie (do 50 razy), gdy nazwa jest zajęta na dysku, jest zarejestrowanym worktree (także
takim, którego folder zniknął bez `git worktree prune`) albo nazwą rekordu w `.git/worktrees`; ścieżka nie
jest więc ponownie użyta, dopóki git albo dysk ją pamięta. Zajęta gałąź dostaje przyrostek `-2`, `-3`, …
Nazwa gałęzi przechodzi `git check-ref-format --branch`.

Worktree utworzone wcześniej zachowują swoje ścieżki z nazwą gałęzi (`wt-fix-the-login-bug`); nic nie jest
przenoszone, a rekordy, status, sprzątanie i usuwanie działają po zapisanej ścieżce. Ustawienie `location`
i zarządzany korzeń działają bez zmian. Git działa bez
promptów (`GIT_TERMINAL_PROMPT=0`, puste `GIT_ASKPASS`), z limitem czasu, argumentami (nie powłoką)
i `--` przed ścieżkami.

Capability `worktree_lifecycle` dodaje nietrwałe `ScanWorktrees` (213) i `RevealWorktree` (215)
oraz trwałe `RemoveWorktree` (214). Starszy worker z samym `worktrees` nadal tworzy worktree,
ale do ich zarządzania UI prosi o aktualizację. Skan zwraca gałąź, ahead/behind (upstream albo baza),
liczbę zmienionych plików (również untracked, bez plików ignorowanych przez Git), niewypchnięte commity, stan merged/unchanged,
HEAD i czas lokalnej aktywności. Skan omija cache wyników procesów git, także bez fetch:
podgląd sprzątania od razu uwzględnia dodanie lub usunięcie zmian lokalnych poza Canopy.
Błąd skanu blokuje usunięcie.

Capability `failed_worktree_cleanup_v1` dodaje nietrwałą komendę `FailedWorktreeCleanup` (238).
Bez tokenu komenda weryfikuje zablokowany wpis na potrzeby ustawień i zwraca token zweryfikowanego
stanu lub powód odmowy. Z tokenem powtarza sprawdzenie i wykonuje potwierdzoną akcję.

### Położenie

Worker ustala zarządzany korzeń raz przy starcie (`resolveWorktreeRoots` w
`apps/worker/src/git/worktree-roots.ts`), w tej kolejności:

1. `CANOPY_WORKTREES_ROOT`: absolutny folder ze środowiska workera, dla workerów w kontenerach i na
   serwerach, gdzie katalog domowy nie jest trwały albo nie jest właściwym miejscem. Względna ścieżka albo
   folder, którego nie da się utworzyć lub zapisać, kończy start kodem 78 (`EX_CONFIG`). Obraz Docker workera
   ustawia `/home/canopy/.local/share/canopy/worktrees`, czyli dotychczasowy folder w wolumenie danych.
2. `~/canopy/worktrees` w katalogu domowym użytkownika workera: macOS `/Users/<user>/canopy/worktrees`,
   Linux `/home/<user>/canopy/worktrees`, Windows `C:\Users\<user>\canopy\worktrees`. Katalog domowy pochodzi
   z `HOME` (Windows: `USERPROFILE`), a bez nich z `os.homedir()`.
3. `<data_dir>/worktrees`, gdy katalogu domowego nie ma albo nie da się w nim utworzyć i zapisać folderu.
   Worker zapisuje wtedy jedno ostrzeżenie w logu (bez sekretów).

Korzeń powstaje z trybem `0700` (tam, gdzie system go obsługuje) i jest brany jako rzeczywista ścieżka.
Ustawienie `location` wygrywa z każdym z nich dla nowych worktree. Każdy worker (lokalny, zdalny, komputer
połączony) ustala swój katalog domowy sam; gateway zna tylko zgłoszony `Hello.worktrees_root`.

**Dotychczasowy korzeń.** Do 2026-11 nowe worktree trafiały do `<data_dir>/worktrees` (na desktopie
`~/Library/Application Support/Canopy/local-worker/data/worktrees`). Nic nie jest przenoszone automatycznie:
istniejące worktree zostają w starym folderze. Gdy `<data_dir>/worktrees` istnieje, worker traktuje go jako
drugi zarządzany korzeń. Skan statusu, lista w Settings, polityki sprzątania, Remove, Reveal i zmiana nazwy
gałęzi akceptują worktree bez `location` pod dowolnym z zarządzanych korzeni, więc żaden stary worktree nie
staje się niezarządzany ani nieusuwalny. Worktree ze skonfigurowanym `location` nadal sprawdza tylko ten folder.

`RemoveWorktree` ponownie sprawdza status, oczekiwany HEAD, warunki polityki i aktywność wątków.
`--force` występuje wyłącznie przy ręcznie potwierdzonym odrzuceniu zmian. Worker zapisuje dokładny
zamiar usunięcia przed operacją git, a wynik w journalu komend; ponowienie po zerwanym połączeniu
lub awarii między usunięciem a zapisem wyniku nie usuwa innej ścieżki ani nie powiela audytu.
Reveal otwiera folder menedżerem plików na komputerze workera (`open`, `explorer.exe`, `xdg-open`);
bez menedżera zwraca komunikat z zaleceniem skopiowania ścieżki. Opener startuje odłączony, z widocznym
oknem, poza przechwytywaniem `runProcess`: jego `windowsHide` uruchamiał Explorer w ukrytym oknie.
Explorer kończy się kodem 1 także po otwarciu folderu, więc na Windows błędem jest tylko nieudany start;
gdzie indziej decyduje kod wyjścia openera.

**Open folder** (na macOS **Open in Finder**; menu kontekstowe wątku i ikona przy „Directory”/„Worktree” w szczegółach wątku)
otwiera tak samo katalog wątku: `RevealThreadDirectory` sprawdza właściciela i aktywny wątek, a gateway
wysyła nietrwałą komendę `RevealPath` (capability `reveal_path`) z `threads.cwd`; worker wymaga
bezwzględnego, istniejącego katalogu. Starszy worker dostaje prośbę o aktualizację, offline — o połączenie.
Akcja jest widoczna tylko wtedy, gdy folder leży na komputerze, który go pokazuje: aplikacja desktop ma własny
gateway (tryb lokalny), wątek nie pochodzi z połączonego komputera, a jego worker to wbudowany worker
aplikacji (`Worker.desktop_bundled`). Inaczej folder otworzyłby się na innej maszynie. Gateway nie przekazuje
`RevealThreadDirectory` połączonym komputerom.

## Nazwy gałęzi

- `PREFIX`: `<prefix>/<slug pierwszej linii wiadomości>` (slug: małe litery ASCII, cyfry i `-`, do 48
  znaków); bez wiadomości `<prefix>/<8 znaków id wątku>`. Nazwa jest ostateczna.
- `TITLE`: slug tytułu przy utworzeniu (jawny tytuł albo tymczasowy z pierwszej linii). Nazwa jest ostateczna.
- `SEMANTIC`: worktree powstaje od razu z **nazwą tymczasową** `<prefix>/<pierwsze słowa>-<losowe>`: do 3 słów
  pierwszej linii (do 24 znaków) i 4 losowe znaki (alfabet folderów), a bez słów `<prefix>/<6 losowych>`.
  Tworzenie wątku nie czeka na model. Gateway (`apps/gateway/src/worktrees/branch-naming.ts`) prosi model
  (`GenerateText`, ten sam wybór instancji i modelu co tytuły, [thread-titles.md](thread-titles.md))
  o `<typ>/<slug>` z typem z listy `feat|fix|refactor|perf|docs|test|chore|build|ci|style` albo o `unclear`,
  gdy rozmowa nie mówi jeszcze, jaka to praca (powitanie, small talk):
  1. zaraz po utworzeniu z pierwszą wiadomością albo po zapisaniu pierwszej wypowiedzi
     użytkownika w [trybie głosowym](codex-adapter.md#rozmowy-głosowe),
  2. po zakończeniu tury (także nieudanej) lub zapisaniu kolejnej wypowiedzi użytkownika.
     Gateway bierze pierwszą i ostatnie trzy prośby z wiadomości tekstowych i końcowych
     transkrypcji użytkownika (do 600 znaków każda) oraz ostatnią odpowiedź agenta
     (do 800 znaków). Sama odpowiedź agenta nie zużywa próby.
  3. łącznie najwyżej 3 próby (`worktrees.branch_attempts`, atomowy claim w bazie, jedna generacja naraz na
     worktree); ta sama rozmowa nie jest wysyłana dwa razy. Jeśli tura kończy się podczas generacji,
     gateway zachowuje oczekujące sprawdzenie i po jej zakończeniu odczytuje najnowszą rozmowę.
     Kilka takich sygnałów scala w jedno sprawdzenie; limit 3 prób nadal obowiązuje.

  `unclear`, odpowiedź spoza formatu, błąd albo timeout zostawiają nazwę tymczasową.
  Następna tura lub wypowiedź może uruchomić kolejną próbę w ramach limitu.
  Żaden błąd generacji ani zmiany nazwy nie przerywa wątku.
  Jednoliniowa nazwa albo `unclear` może być otoczona blokiem kodu Markdown (także z oznaczeniem języka);
  dodatkowa treść w osobnych liniach jest odrzucana. Opis błędu, oczekiwanego zachowania lub zmiany UI
  określa zadanie również jako pytanie albo opinia. Nazwy załączników są kontekstem; model nazywa zmianę,
  nie załącznik. Generowanie używa tekstu prośby, bez obrazu i ścieżek załączników.

  Przykłady (prefiks `canopy`):
  - „Fix the login redirect loop after sign-out” → `canopy/fix-the-login-k3f9`, kilka sekund później
    `fix/login-redirect-loop`.
  - „siema” → `canopy/siema-x7q2`, model odpowiada `unclear`; po turze z prośbą „Napraw niestabilny test
    uploadu” → `test/fix-flaky-upload`.
  - Długa polska wiadomość „Implementujesz docelową architekturę agenta AI…” → `canopy/implementujesz-docelowa-m4tc`,
    potem np. `feat/agent-target-architecture`.

  **Zmiana nazwy** (`RenameWorktreeBranch`, `git branch -m` na workerze) następuje tylko, gdy wszystkie warunki
  są spełnione; inaczej nazwa zostaje na zawsze (`branch_source = kept`):
  - gałąź nadal jest wybrana w tym worktree, a gateway nie zgłosił innej gałęzi ani odłączonego HEAD
    ([Bieżąca gałąź](#bieżąca-gałąź));
  - gałąź nie ma upstreamu i nigdy nie była wypchnięta (żaden remote nie ma gałęzi o tej nazwie);
  - HEAD tego worktree nie przechodził na inną gałąź ani nie zmieniał nazwy (reflog worktree bez `checkout:`
    i `Branch: renamed`), więc agent ani użytkownik nie wybrał innej gałęzi i nie nazwał jej sam;
  - nazwa jest nadal tymczasowa (nie `PREFIX`/`TITLE`, nie wygenerowana wcześniej).

  Docelowa nazwa przechodzi `check-ref-format`; zajęta lokalnie albo na którymś remote dostaje przyrostek
  `-2`, `-3`, … Folder worktree się nie zmienia. Nowa nazwa trafia do wątków przez zwykłe strumienie, a tooltip
  i panel do tego czasu mówią „Canopy renames this branch when the task is clear.”
  (`ThreadWorktree.provisional_branch`). Ręczną nazwę ustawia się dziś przez git w worktree (`git branch -m`,
  `git switch -c`); Canopy jej nie nadpisuje.

  Stan w bazie (migracja `0087_worktree_branch_names`): `branch_source` (`provisional`, `generated`, `kept`,
  `fixed`; dotychczasowe worktree to `fixed`), `branch_attempts`, `provisional_branch` (nazwa z utworzenia).

  **Zgodność:** sprawdzenia „nigdy niewypchnięta” i „bez zmiany gałęzi” wykonuje worker z capability
  `provisional_branches` (`RenameWorktreeBranch.provisional`). Starszy worker dostaje jedną próbę zaraz po
  utworzeniu i dotychczasowe sprawdzenia (wybrana, bez upstreamu), bez ponowień po turach.
  `WORKER_LINK_PROTOCOL` bez zmian.

  Generowanie nazwy przechodzi wyłącznie przez oficjalny harness workera, także
  dla Groka native i proxy (izolowana sesja CLI przez ACP, bez narzędzi i kontekstu repozytorium).
  CLIProxyAPI może być konfiguracją harnessu; gateway ani worker nie wywołuje bezpośrednio API modelu.
  Prompty i odpowiedzi nie trafiają do logów; log zawiera tylko id worktree i ogólny powód: niejasne
  zadanie, nieprawidłowy format odpowiedzi, niedostępna generacja, worker offline przed zmianą nazwy,
  błąd komendy albo odmowa zmiany nazwy. Surowe błędy harnessu i workera nie trafiają do tego logu.

## Przepływy UI

### Settings → Worktrees (grupa Workspace)

Nagłówek: „Applying settings for **[All projects | projekt]** across **[All computers | komputer]**”
(dwa własne pickery z kitu). W web/desktop zakładka **New worktrees** grupuje ustawienia Creation, Branches i New threads.

- **Creation:** Worktree location (pole tekstowe, pusty = zarządzany przez Canopy, opis, że istniejące
  zostają; w zakresie komputera placeholder i podpowiedź dziedziczenia pokazują zgłoszony
  `worktrees_root` tego workera, w szerszych zakresach „Managed by Canopy”), Start from remote (przełącznik), Advanced (zwijane): Remote.
- **Branches:** Branch naming (Semantic prefix / Prefix / Thread title), Branch prefix.
- **New threads:** Default workspace (Current checkout / New worktree).
- **Cleanup rules** zawiera polityki sprzątania i ochronę zmian lokalnych.
- **Manage worktrees** pokazuje listę w wybranym zakresie (przy wyborze workera z połączonego komputera ta zakładka jest ukryta), status, akcje Copy path i Reveal
  on computer, Remove, Refresh, „Preview cleanup” i „Run cleanup”. Preview pokazuje
  „Will remove N worktrees” oraz przyczynę pozostawienia pozostałych.
- **Locked worktree:** „Clean up” przy zweryfikowanej pozostałości próby albo przyczyna, dla której
  worker nie może jej sprzątnąć. Akcja wymaga osobnego potwierdzenia.

Każde pole pokazuje wartość efektywną; nadpisane w bieżącym zakresie ma „Reset” (wraca do wartości
odziedziczonej, opisanej skąd pochodzi). Zapis od razu, z wersją; konflikt przeładowuje.

`?project=<id>` otwiera stronę od razu w zakresie tego projektu. Ustawienia projektu (Projects →
projekt → Workspaces w web/desktop) mają grupę **Worktrees** z tym samym Default workspace w zakresie projekt × All computers: wybór
checkoutu albo nowego worktree per projekt bez szukania zakresu na stronie Worktrees.

### Kompozytor nowego wątku

W web/desktop i natywnym mobile wysłanie pierwszej wiadomości od razu otwiera widok przygotowania
wątku: wiadomość użytkownika i listę kroków przed pracą agenta. Lista pokazuje
sprawdzenie workspace'u, opcjonalny fetch zdalnej gałęzi, utworzenie worktree,
przygotowanie wiadomości i start wątku. Statusy wynikają z faktycznych operacji,
bez pozorowanego postępu i bez wykonywania `git pull` w źródłowym checkoutcie.
Worker z capability `worktree_progress_v1` raportuje osobno sprawdzenie repozytorium,
fetch i checkout; starszy pokazuje zbiorczy krok tworzenia worktree. Nieudany
opcjonalny fetch zachowuje dotychczasowy fallback do lokalnej bazy i wyjaśnia go
przy pominiętym kroku.

Po wstępnej walidacji gateway zapisuje główny wątek użytkownika z ID żądania,
zanim worker rozpocznie Git. Wątek trafia na listę i można wrócić do niego
podczas przygotowania. `cwd` i `worktree_id` są nadawane raz, razem z pierwszą
wiadomością i poleceniem startu w outboxie. Do tego momentu wątek nie przyjmuje
kolejnych tur ani celów. Przy błędzie Git lub po restarcie gatewaya wątek pozostaje
na liście z powodem odmowy lub przerwania. Wcześniejsze opuszczenie strony
nie przerywa pracy. Po zakończeniu przygotowania klient zastępuje adres widoku
adresem tego samego wątku.
BFF przechowuje krótkotrwały postęp, aby odświeżenie widoku mogło go wznowić;
nie jest to trwała historia operacji Git. Natywny mobile odbiera strumień bez BFF,
a po utracie połączenia lub restarcie najpierw sprawdza dostarczenie trwałego requestu,
bez automatycznego ponawiania tworzenia worktree
([mobile.md](mobile.md#przygotowanie-nowego-wątku)). Błąd pozostawia prompt w lokalnym szkicu
i pokazuje nieudany krok. Szczegóły retencji i API: [ui-api.md](ui-api.md#przygotowanie-nowego-wątku).

Pod polem wiadomości, obok pickera maszyny: **workspace picker** (pill z ikoną gałęzi):

- grupa **Workspace:** Current checkout, New worktree,
- grupa **Previous worktrees:** ostatnie worktree tego projektu na tej maszynie (gałąź, wiek).

Obok **ref picker** („Search refs…”): gałąź domyślna oznaczona „default”, bieżąca „current”.

- **New worktree:** ref to baza nowej gałęzi (domyślnie gałąź domyślna).
- **Current checkout:** picker przełącza istniejącą lokalną albo znaną zdalną gałąź checkoutu projektu.
- **Previous worktree:** picker przełącza gałąź wybranego worktree, również odkrytego poza Canopy.
  Odczyt i operacja dotyczą tego katalogu, a nie checkoutu projektu.

`ListWorkspaceBranches` i `SwitchWorkspaceBranch` przyjmują id workspace'u oraz opcjonalne id worktree,
bez ścieżki od klienta. Gateway sprawdza właściciela, workspace oraz aktualną dostępność worktree;
dla odkrytego wpisu ponawia discovery. Samo przełączenie nie rejestruje zewnętrznego worktree.
Gateway i worker blokują zmianę podczas pracy któregokolwiek wątku w tym checkoutcie, jak w podsumowaniu.
Bez zmian lokalnych wybór przełącza gałąź od razu. Zmiany lokalne wymagają dialogu stash & pop opisanego
wyżej. Web, desktop i mobile czekają z wysłaniem nowego wątku na wynik przełączania.
Worker wymaga `workspace_branch_switch_v1`, a linked home `remote_workspace_branch_switch_v1`.
Starsze wersje pokazują powód aktualizacji. Lokalizacja wątku pozostaje niezmienna.
Po sukcesie picker od razu pokazuje nową gałąź, a istniejące wątki checkoutu dostają aktualizację HEAD
oraz komunikat i notatkę dla następnej tury agenta.

Kompozytor web/desktop zachowuje ostatni odczyt Git w ograniczonym cache karty,
według zakresu gatewaya i tożsamości workspace'u, w tym workera i katalogu.
Odczyt jest odświeżany w tle po otwarciu kompozytora lub pickera i po powrocie
workera online. Przejściowy błąd zachowuje ostatni wynik, a po utracie dostępu
klient usuwa poprzednie dane dla tego workspace'u. Gdy cache jest pusty, kompozytor
może od razu pokazać gałąź zaobserwowaną w wątku z dokładnie tego checkoutu.
W trakcie pierwszego odczytu pozycja trybu workspace'u pozostaje pusta. Jeśli
wskazanego worktree brakuje w zapamiętanym wyniku, kompozytor czeka na nowy
odczyt. Jeśli wcześniejszy odczyt jest już w toku, po nim następuje kolejny.
Wysłanie jest zablokowane do potwierdzenia wskazanego worktree lub zmiany
wyboru. Zapis ustawień worktree i aktualizacja rekordów workerów przez synchronizację
usuwają zapamiętane wyniki Git, aby kompozytor odczytał nowe ustawienia dziedziczone.
W wąskim kompozytorze selektor uprawnień zajmuje tylko potrzebne miejsce, a
długa nazwa gałęzi zachowuje pełną wartość w podpowiedzi i nazwie dostępności.
Edycja wyboru i przełączanie gałęzi wymagają odczytu opcji, połączenia z gatewayem
i workerem z capability `worktrees` oraz katalogu w repo Git. Tryb domyślny
pochodzi z efektywnych ustawień (projekt × komputer).

### Wątek

Nagłówek wątku: chip z bieżącą gałęzią albo „Detached at ‹commit›” (tooltip: ścieżka worktree); chip i akcja w panelu szczegółów
otwierają wspólny dialog statusu i zarządzania. Karta pokazuje ahead/behind, zmienione pliki,
niewypchnięte commity, ostatnią aktywność i akcje jak w Settings. Po usunięciu pozostaje informacja
o usuniętym worktree i historia wątku. Offline akcje workera są wyłączone z przyczyną;
ścieżkę nadal można skopiować. Wiersz i karta hover w sidebarze pokazują gałąź
([threads.md](threads.md#wiersz-wątku)). Panel web/desktop i mobile
pokazuje pełną ścieżkę i osobny picker gałęzi opisany wyżej; „Manage worktree” otwiera dialog statusu.

## Interakcje

- **Tury w toku:** worktree nigdy nie jest usuwany, gdy którykolwiek wątek go używający ma turę,
  zadanie w tle albo oczekującą interakcję (sprawdzane w gatewayu i ponownie na workerze).
  Gateway chroni też tworzenie wątku, aktywny cel i oczekujące komendy startowe.
- **Szyna agentów (`spawn_thread`) i wątki boczne:** domyślnie dziedziczą katalog i rekord worktree
  rodzica, niezależnie od domyślnego trybu zakresu. `workspace_mode = inherit_parent` robi to jawnie;
  `checkout` wybiera checkout workspace'u, `new_worktree` tworzy izolowaną gałąź (`base_ref` opcjonalny),
  `default` rozstrzyga domyślny tryb projektu × workera. Migracja `0068` pozwala dziecku wybrać
  inne miejsce tylko w tym samym projekcie, workspace i na tym samym workerze. Właściciel, drzewo,
  limity, routing interakcji i uprawnienia nadal są dziedziczone i egzekwowane w gatewayu/bazie.
- **Fork („Fork from here”):** nowy wątek główny w tym samym worktree co źródło.
- **Boty i harmonogramy:** `start_thread.workspace_mode` i `NewThreadSchedule.workspace_mode`
  obsługują domyślny tryb zakresu, checkout, nowy worktree oraz dziedziczenie. Bot/harmonogram
  nie ma własnego katalogu: `inherit_parent` wymaga `parent_thread_id` istniejącego wątku tego samego
  właściciela, projektu i workspace'u; harmonogram wymaga też placement `specific`. Powstaje wątek
  główny dziedziczący tylko miejsce, bez historii dostawcy. `base_ref` wybiera bazę nowego worktree.
  Ustawienia rozstrzygają się przy wykonaniu zadania. Nowy worktree wymaga workera online; offline
  harmonogram zachowuje termin i ponawia po powrocie workera, bez zwiększania liczby wykonań.
  Dla konkretnego wystąpienia gateway rezerwuje workspace i identyfikator przygotowania przed
  wywołaniem Git. Wyłączenie Threads unieważnia dzierżawę harmonogramu. Jeśli worker dokończy
  wtedy checkout, gateway zapisuje go w inwentarzu. Ponowione wystąpienie używa tego samego
  katalogu, również po restarcie gatewaya. Zaktualizowany worker zapisuje także udany
  wynik komendy przygotowania w swoim journalu i oddaje go przy ponowieniu po utracie ACK.
  Przy starszym workerze gateway wykorzystuje checkout zapisany już w inwentarzu, lecz nie ma lokalnego
  potwierdzenia do odtworzenia po utracie pierwszego wyniku. Pominięte lub anulowane wystąpienie pozostawia
  katalog dostępny do zwykłego sprzątania worktree zgodnie z regułami właściciela.
  Wakeup istniejącego wątku zachowuje jego bieżące miejsce. Opcje są dostępne w narzędziach i API;
  ten etap nie dodaje kontrolek w interfejsie harmonogramów ani testów UI.
- **Połączone komputery:** etap 1 odmawia tworzenia i wyboru worktree przez połączenie komputerów
  z czytelnym komunikatem: otwórz Canopy na komputerze, na którym jest workspace. Kompozytor
  oferuje tam bieżący checkout; ustawienia worktree dotyczą lokalnych projektów i workerów.
  Gateway odrzuca zdalne żądanie worktree przed wysłaniem, aby starszy dom nie zignorował nowych pól
  i nie utworzył wątku w checkoutcie. Obsługa zdalna wymaga negocjowania capability gatewaya.
  Docelowo worktree żyje na domu wątku i jest tworzone według **jego** ustawień.
  Przeniesienie wątku (etap 8 linked computers): cel tworzy nowy worktree, jeśli gałąź jest wypchnięta
  (baza = gałąź na remote, ta sama nazwa), inaczej kontynuacja z notatką przekazania w checkoutcie
  projektu na celu (etap 5 tego planu).
- **Archiwizacja i usunięcie wątku:** usunięcie wątku może usunąć jego
  worktree (ustawienie), archiwizacja wszystkich wątków spełnia regułę `cleanup_settled`.

## Sprzątanie (etap 2)

- Silnik działa w **gatewayu** przy starcie, co 1 h i przy połączeniu workera. Rozstrzyga ustawienia
  właściciela × projektu × komputera, pyta właściciela katalogu przez `ScanWorktrees` po fetch,
  stosuje alternatywne reguły i wysyła `RemoveWorktree`. Inaktywność uwzględnia aktywność wszystkich
  współdzielących wątków, plików, indeksu i refloga worktree. Przy zamykaniu gateway kończy
  okresowy przegląd przed kolejnym worktree. Może przerwać oczekiwanie na odczyt statusu
  lub potwierdzenie merge. Jeśli już zarezerwował usunięcie, rozlicza je według zapisanej komendy.
- Harmonogram ponawia zarezerwowane usunięcia na dostępnych workerach, również po zmianie reguł.
  Przy wyborze nowych kandydatów pomija zewnętrzne i zajęte worktree, ochronę po archiwizacji oraz
  workery offline lub bez obsługi sprzątania. Dla każdego zakresu projektu i workera odczytuje reguły.
  Jeśli żadna nie może zadziałać, pomija skan Git. Przy regule nieaktywności wystarczy niedawna
  aktywność zapisana w gatewayu. Reguły merged i unchanged wymagają sprawdzenia checkoutu.
  Dla wybranego wpisu gateway ponownie odczytuje ustawienia przed oceną.
- W jednym przebiegu udany skan odświeża refy dla kolejnych kandydatów z tej samej ścieżki
  repozytorium i remote na tym samym połączeniu workera. Każdy kandydat ma osobny odczyt statusu
  i dowodu scalenia. Po błędzie pierwszego skanu kolejny kandydat ponawia fetch.
  Merge w trakcie przebiegu może zostać zauważony przy kolejnym odświeżeniu.
  Przed usunięciem checkoutu worker wykonuje własny fetch i ponownie sprawdza HEAD oraz stan lokalny.
- Archiwizacja dowolnego nieusuniętego wątku chroni współdzielone worktree przez **24 godziny**.
  Ochrona blokuje wszystkie reguły, również merged, unchanged i inactive, niezależnie od włączenia
  „Archived threads”. Obowiązuje przy starcie, połączeniu workera oraz „Run cleanup”; preview pokazuje
  „Kept: archived less than 24 hours ago”. Czas pochodzi z trwałego `threads.archived_at`, więc restart
  go nie skraca. Przywrócenie wątku cofa zgodę reguły archived, a kolejna archiwizacja rozpoczyna nowe
  24 godziny. Przy kilku wątkach decyduje ostatnia archiwizacja; usunięte wątki nie przedłużają ochrony.
  Ręczne Remove nadal działa z dotychczasowymi potwierdzeniami. Upływ 24 godzin tylko odblokowuje
  ocenę polityk podczas kolejnego przebiegu sprzątania; nie wymusza usunięcia.
- Włączenie reguły „Archived threads” lub „Deleted threads” jest zgodą na usunięcie checkoutu
  wraz z lokalnymi plikami, gdy wszystkie współdzielące wątki spełniają tę regułę. Nie wymaga
  dowodu merge ani braku niewypchniętych commitów: squash i usunięcie gałęzi z remote nie blokują
  tej decyzji. Gałąź z lokalnymi zmianami lub niewypchniętymi commitami zawsze pozostaje.
  Samo zakończenie tury ani włączenie innej reguły nie udziela takiej zgody.
- Pliki ignorowane przez Git (np. zależności i wyniki buildów) nie uczestniczą w ocenie zmian,
  unchanged ani lokalnej aktywności plików; znikają razem z checkoutem. Zmiany katalogu lub indeksu
  nadal mogą aktualizować czas aktywności. Pozostałe reguły i ręczne Remove wymagają jawnego
  potwierdzenia zwykłych zmian lokalnych lub niewypchniętych commitów, także przy wyłączonym
  „Keep worktrees with local changes”. Czysty worktree bez własnych commitów może być usunięty,
  choć nie miał upstreamu.
- „Merged”: po udanym fetch do gałęzi domyślnej lub bazowej: przodek (`merge-base --is-ancestor`),
  wszystkie commity patch-equivalent (`git cherry`, bez pomijania własnych merge commitów) albo cały
  diff merge-base → HEAD zawarty w bazie. Ostatni wariant sprawdza odwrócenie patcha w osobnym indeksie,
  bez zmiany checkoutu i indeksu użytkownika; obsługuje wielocommitowy squash. Częściowo scalona gałąź
  zostaje. GitHub: gateway odczytuje zamknięte PR-y przez konto właściciela z dostępem do projektu worktree i uznaje
  tylko PR z `merged = true`, tym samym repo, gałęzią i dokładnym HEAD. Worker dostaje wyłącznie
  owner/repo i potwierdzony SHA, ponownie sprawdza je przed usunięciem; żadnych poświadczeń.
  Błąd konektora zostawia niezależny wynik gita; błąd fetch blokuje usunięcie. Commity potwierdzone
  jako scalone nie są traktowane jako niewypchnięta praca.
- W web/desktop **Settings → Worktrees → Manage worktrees → Preview cleanup** pokazuje wynik
  reguł dla każdego worktree, także pomijanego przez harmonogram. Ręczny podgląd i **Run cleanup now**
  odświeżają każdy skanowany checkout.
- Gateway rezerwuje rekord w transakcji z blokadami wątków i worktree, a triggery blokują wyścig
  z nową turą/wątkiem/celem. Przed utrwaleniem komendy w rezerwacji ponownie sprawdza zgodę reguły zamkniętych wątków;
  okres ochronny po archiwizacji jest również sprawdzany pod blokadą przed zapisem automatycznej komendy.
  Otwarcie albo przywrócenie wątku podczas rezerwacji jest odrzucane. Po usunięciu checkoutu można
  przywrócić historię, ale nie uruchomić nowej pracy w usuniętym katalogu. Wstrzymany cel zamkniętego
  wątku sam nie oznacza aktywnej pracy; aktywne zasoby nadal blokują usunięcie.
  Worker niezależnie sprawdza własny journal i blokuje nowe starty pod usuwaną
  ścieżką. Główny checkout, ścieżka poza pierwotnym korzeniem, dowiązanie poza korzeń, inna gałąź,
  brak rejestracji git albo zablokowane worktree są odrzucane.
- **Delete safe local branches** jest domyślnie wyłączone. Po włączeniu worker może usunąć lokalną gałąź
  po usunięciu czystego worktree Canopy. Wszystkie jego nieusunięte wątki muszą być zarchiwizowane.
  Gateway sprawdza też, czy inny otwarty wątek używa gałęzi, również jako bazy własnego worktree.
  Różne katalogi projektu na jednym workerze mogą współdzielić referencje Git. Dlatego taka sama nazwa
  bazy otwartego wątku chroni gałąź również przy różnych ścieżkach repozytorium.
  Worker sprawdza dokładny commit, dowód scalenia i rejestrację gałęzi w innych checkoutach Git.
  Przy squashu dowodem może być zgodność wszystkich ścieżek zmienionych przez gałąź ze stanem w bazie
  albo scalony PR dla dokładnego SHA. Worker chroni gałęzie rozwojowe
  (m.in. `main`, `master`, `dev`, `develop`, `next`), bazę worktree i domyślną gałąź repozytorium.
  Gałąź na serwerze pozostaje dostępna.
- Gdy merge lub archiwizacja nastąpi po usunięciu worktree, kolejny przebieg sprzątania wraca do zapisanej
  nazwy i SHA. Dotyczy to czystych worktree usuniętych przy włączonej opcji przez workera obsługującego
  tę funkcję. Starsze usunięcia i gałęzie bez takiego zapisu pozostają poza zakresem. Wyłączenie opcji
  wstrzymuje kolejne próby. Gateway zapisuje token próby i sprawdza uprawnienie do usunięcia
  gałęzi w jednej transakcji. Po jej zatwierdzeniu wysyła polecenie. W razie utraty odpowiedzi
  ponawia ten sam identyfikator w trybie `reconcileOnly`, który odczytuje wynik poprzedniej próby.
  Historia wątku pozostaje dostępna.
- Offline: kandydaci czekają do połączenia workera. Rozpoczęte usunięcie zachowuje ten sam identyfikator
  komendy w bazie i wraca po reconnect/restarcie. `removed_at` i audit `worktree.removed` zapisują się
  atomowo i tylko raz. Jawny błąd workera zwalnia rezerwację; timeout/rozłączenie zostawia ją do ponowienia.

### Worktree Autoresearch

Przy tworzeniu wątku badacza, wykonawcy lub recenzenta gateway zapisuje w tej samej transakcji
identyfikator oryginalnego worktree Canopy, katalog, gałąź i commit bazowy. Nazwę gałęzi może
zaktualizować wyłącznie potwierdzona przez workera zamiana nazwy tymczasowej na wygenerowaną.
Starsze badania bez potwierdzonego powiązania, wątki planowania i główny checkout pozostają poza
zakresem automatycznego sprzątania Autoresearch.

Po zakończeniu badania archiwizacja lub usunięcie wątku uruchamia trwałe zlecenie. Usunięcie badania
zachowuje zlecenie, a wycofanie transakcji cofa również jego aktywację. Gateway sprawdza małe partie
zleceń i wraca do odłożonych prób co godzinę. Musi pasować co najmniej jedna reguła właściciela
dla danego projektu i workera. Domyślnie wszystkie są wyłączone. Zarchiwizowany wątek chroni
worktree przez 24 godziny. Po usunięciu wątku ten okres ochronny przestaje obowiązywać.

Harmonogram ogólny i **Run cleanup now** pomijają te worktree przy wyborze nowych kandydatów.
Autoresearch zachowuje katalog, jeśli inny wątek go współdzieli, istnieją zależności, trwa praca
lub użytkownik kontynuuje rozmowę. Dotyczy to również zarchiwizowanych wątków. Gateway sprawdza
powiązania ponownie przy rezerwacji i przed wysłaniem komendy. Worker usuwa tylko czyste,
niezmienione worktree z HEAD na pierwotnym commicie, bez wymuszania i bez usuwania gałęzi,
także przy włączonym **Delete safe local branches**. Pliki ignorowane przez Git podlegają tym samym
zasadom co w zwykłych worktree. Po utracie odpowiedzi wspólny harmonogram ponawia zapisaną
komendę z tym samym identyfikatorem. Jeśli pojawiła się nowa zależność, gateway zachowuje
rezerwację i wstrzymuje ponowienie do ustania tej zależności. Ręczne **Remove** zachowuje
zwykłe potwierdzenia.

## Bezpieczeństwo

- **Konfinacja ścieżek:** worker sam liczy ścieżkę pod zarządzanym korzeniem albo skonfigurowanym
  absolutnym folderem i sprawdza ją po `realpath`; gateway sprawdza ponownie, że zwrócona ścieżka jest pod
  tym korzeniem, zanim zapisze rekord. Zmiana nazwy i usuwanie działają tylko pod korzeniami.
  Folder repozytorium pod korzeniem nie może być dowiązaniem poza korzeń. Sam skonfigurowany korzeń
  może być dowiązaniem; worker sprawdza jego rzeczywistą ścieżkę, a zwraca zapis z ustawień.
- **Bez dowolnych komend:** UI wybiera tylko tryb, ref, istniejący rekord (id) i ustawienia. Ref
  i gałąź przechodzą przez `check-ref-format`/`rev-parse --verify`, git dostaje argumenty, nigdy powłokę.
- **Owner scoping:** ustawienia, rekordy worktree, workspace i worker są filtrowane po właścicielu; id
  worktree innego właściciela albo innego projektu/workspace'u jest odrzucane.
- Sekrety: brak; fetch używa poświadczeń git urządzenia, a błędy są skracane (bez URL-i z tokenami).

## Plan etapów

Każdy etap to osobny PR w stosie (`feat/worktrees-N`), kompletny i działający sam.

1. **Rdzeń — gotowy, draft PR #74 (`feat/worktrees-1`):** ustawienia Creation/Branches/domyślny tryb z zakresami, `ListGitRefs`,
   `CreateWorktree`, `RenameWorktreeBranch`, nazwy gałęzi (w tym semantyczne), pickery w kompozytorze,
   worktree wątku w nagłówku, panelu i karcie hover; testy integracyjne z prawdziwym repo.
2. **Sprzątanie i zarządzanie — gotowe, draft PR #82 (`feat/worktrees-2`, baza `feat/worktrees-1`):** pola Cleanup,
   `ScanWorktrees`/`RemoveWorktree`/reveal, silnik w gatewayu, raport dry-run, audyt i trwałe ponawianie,
   ochrona tur i zmian, lista w Settings, status i akcje wątku, poprawiony układ kompozytora.
3. **Szyna i automaty — gotowe (`feat/worktrees-3`, baza `feat/worktrees-2`):** własny worktree,
   checkout albo dziedziczenie dla `spawn_thread`, botów i harmonogramów; domyślne ustawienia zakresu,
   wykrywanie squash/rebase merge i potwierdzenie PR przez konektor GitHub. Oryginalny etap 3
   (status wątku) wszedł do etapu 2, a oryginalny etap 4 jest dostarczany tutaj jako etap implementacji 3.
5. **Połączone komputery i przeniesienia:** negocjowanie obsługi worktree na domu wątku, zdalne
   refy i tworzenie/użycie worktree; worktree na celu z wypchniętej gałęzi przy „Move to…”, inaczej notatka
   przekazania.

Stos etapów 1–2: draft PR-y #74 i #82, stack #83. Numer 5 zachowuje oznaczenie z pierwotnego planu.
Kontrolki opcji automatyzacji w UI mogą zostać dodane osobno; edytor harmonogramu zachowuje pola ustawione przez API.

## Weryfikacja (etap 1)

- `tests/integration/worktrees.test.ts`: gateway + PostgreSQL + prawdziwy `WorkerHost` i repo
  tymczasowe (bare origin + klon): refy, worktree z lokalnej i zdalnej bazy, wybór wydłużonego limitu
  i wysłanie terminu rozpoczęcia checkoutu przez gateway, wygaśnięcie równoległego żądania podczas
  rzeczywistego hooka Git, raportowanie postępu i uruchomienie wątku po zwolnieniu hooka, nazwy gałęzi
  (w tym semantyczny prefiks przez zaślepkę `GenerateText`), konfinacja ścieżek, owner scoping, ustawienia
  w czterech zakresach ze źródłem dziedziczenia i konfliktem wersji, wątki boczne, ponowne użycie,
  wzmianki plików pierwszej wiadomości rozstrzygane względem nowego, użytego ponownie i odziedziczonego worktree,
  odmowa operacji zdalnych i starszy worker bez capability. Start z remote obejmuje inny upstream,
  gałąź origin o tej samej nazwie i fallback po błędzie fetch. Test schematu sprawdza też niezmienność
  i spójność przypięcia worktree.

## Weryfikacja (etap 2)

- `tests/integration/worktree-lifecycle.test.ts`: prawdziwy gateway ↔ worker przez gRPC, PostgreSQL
  i repo git; każda polityka, współdzielenie worktree, preview/execute, jawne potwierdzenie zmian
  i niewypchniętych commitów, zachowanie/usuwanie gałęzi, offline/reconnect, utracone potwierdzenie,
  pojedynczy audyt, aktywne tury/interakcje/zadania, rezerwacja kontra nowa tura, pierwotny folder,
  błąd fetch, owner scoping i konfinacja ścieżek. Lista migracji zawiera `0067`.
- `tests/integration/worktree-closed-cleanup.test.ts`: pliki ignorowane przy każdej regule i ręcznym
  Remove, zgoda Archived/Deleted na odrzucenie zwykłych plików i usunięcie checkoutu przy
  niewypchniętych commitach, zachowanie gałęzi, otwarty współdzielący wątek, wstrzymany cel,
  przywrócenie przed i podczas rezerwacji oraz ponowne sprawdzenie HEAD i pracy w tle na workerze.
  Obejmuje także 24-godzinną ochronę po archiwizacji, jej ponowienie i współdzielenie, ręczne usunięcie
  oraz archiwizację między skanem a rezerwacją usunięcia.
  `worktree-merged.test.ts` obejmuje również squash, usunięcie gałęzi z origin i późniejszą edycję
  tych samych linii na bazie, gdy aktualny diff nie pozwala już potwierdzić scalenia.
  `worktree-continuation.test.ts` i `worktree-continuation-linked.test.ts` sprawdzają kontynuację
  z usuniętego worktree: świeżą sesję z fragmentem widocznej historii, wybraną bazę, izolację
  właścicieli, idempotentne ponowienia, zapytanie Git poza transakcją bazy, ponowne użycie worktree
  zarejestrowanego przez przerwaną próbę i routing do komputera źródłowego.

## Weryfikacja (bieżąca gałąź)

- `tests/integration/git-heads.test.ts`: gRPC gateway ↔ prawdziwy WorkerHost i git; gałąź utworzona przez
  agenta w worktree na żywo w strumieniu wątku, baza bez zmian, status po zmianie gałęzi, odłączony HEAD,
  gałąź checkoutu workspace'u, nadrobienie zmiany po ponownym połączeniu oraz odrzucenie zgłoszeń dla wątków
  innego workera i niepoprawnych nazw.
- `tests/integration/thread-branches.test.ts`: lokalny i zdalny wybór, aktualizacja strumienia, komunikat
  i kontekst następnej tury; odmowy dla zmian lokalnych, zajętej gałęzi, aktywnej/kolejkowanej tury,
  innego właściciela i starszego workera.
- `tests/integration/external-worktrees-linked.test.ts`: wybór na domu wątku, kwalifikowane identyfikatory,
  HEAD i komunikat u odbiorcy oraz odmowa starszego domu mimo nieaktualnych capabilities wywołującego.
- `tests/integration/composer-shell.test.ts`: notatka o zmianie gałęzi w rzeczywistym wejściu harnessu
  po `! shell`, także po nieudanym poleceniu, które nie uruchomiło agenta.

## Weryfikacja (nazwy folderów)

- `apps/worker/src/git/worktrees.test.ts`: prawdziwy git; losowe nazwy, pominięcie zajętego pliku,
  zarejestrowanego worktree bez folderu i nazwy rekordu git oraz błąd `PATH_EXISTS`, gdy wszystko zajęte.
- `tests/integration/worktrees.test.ts`: nowe worktree pod korzeniem i skonfigurowanym `location` mają losowe,
  różne foldery przy tej samej gałęzi.
- `tests/integration/worktree-creation-failure.test.ts`: na Linuksie rzeczywisty timeout z częściowym
  checkoutem uruchomionym przed upływem limitu przygotowania. Na Linuksie i w natywnym zadaniu CI dla Windows
  testy sprawdzają powodzenie wolnego checkoutu rozpoczętego w terminie oraz odtwarzają stan po zatrzymaniu Git
  na jego rzeczywistej rejestracji (bez indeksu i pliku `.git`, z pustym `index.lock`).
  Sprawdzają też ochronę obcych rejestracji i gałęzi, lokalnych plików, dowiązań
  i niepustego `index.lock`.
- `apps/worker/src/git/failed-worktree-cleanup.test.ts` odtwarza częściowy checkout w prawdziwym Git.
  Sprawdza zachowanie zwykłego worktree i lokalnej gałęzi, potwierdzenie po restarcie workera, odmowę
  przy braku zapisu próby, zmienionych plikach, naprawionym checkoutcie i wpisach podmienionych
  po odczycie, a także równoległe żądania i zmianę metadanych przed usunięciem.

## Weryfikacja (nazwy gałęzi)

- `tests/integration/branch-names.test.ts`: gRPC gateway ↔ prawdziwy WorkerHost, PostgreSQL i git, zaślepka
  `GenerateText` na workerze; jasna pierwsza wiadomość (zmiana nazwy na żywo, ten sam folder), niejasna
  (`unclear`, zmiana po następnej turze z kontekstem rozmowy), kolizja z gałęzią lokalną i zdalną (`-2`),
  brak zmiany po wypchnięciu, po przełączeniu tam i z powrotem, po ręcznej zmianie nazwy (bez pytania modelu),
  błąd generacji bez wpływu na wątek i limit 3 prób.
- `tests/integration/worktrees.test.ts`: starszy worker bez `provisional_branches` (jedna próba po utworzeniu).
- `tests/integration/grok-text-generation.test.ts`: semantyczna nazwa przez harness Groka bez zmian.

## Weryfikacja (etap 3)

- `worktree-automation.test.ts`: gRPC gateway ↔ rzeczywisty WorkerHost, PostgreSQL i git; dziedziczenie
  dziecka, jawny checkout/nowy worktree/domniemanie zakresu, replay wywołania, boty, harmonogramy,
  zmiana ustawień przed wykonaniem, offline/reconnect, sprzątanie i odrzucenie cudzego projektu.
- `worktree-merged.test.ts`: wielocommitowy squash, rebase/cherry-pick i częściowe scalenie;
  status i bezpieczne sprzątanie po fetch.
- `worktree-github.test.ts`: prawdziwy transport MCP do zaślepki GitHub, grant projektu i właściciel,
  closed bez merged, nieaktualny SHA i usunięcie po potwierdzeniu PR bez sekretów na workerze.
- Migracja `0068` aktualizuje triggery miejsca wątku; test schematu sprawdza listę i idempotencję migracji.
