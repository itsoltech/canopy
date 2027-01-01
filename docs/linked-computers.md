# Połączone komputery

Status (2027-01-01, kod źródłowy). Bezpośrednie połączenie obsługuje
[katalog zdalnego Agent Desktop](automation-tools.md#operacje-zdalne-agent-desktop)
w wątkach i prywatnych rozmowach z botami.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-26, kod źródłowy). Przy wysyłaniu wiadomości do wątku na
połączonym komputerze obowiązuje [Playful mode](ui-api.md#wskazówki-dla-agenta)
urządzenia z kompozytorem. Domowy gateway wątku dodaje wskazówkę przy wysyłce
do workera. Starszy gateway pomija nieznane pole. Dostępność zależy od [wydania](release.md).

Status (2026-12-26, kod źródłowy). Decyzja o [operacji SSH](execution.md#stała-sesja-ssh)
wymaga uwierzytelnienia właściciela na domowym gatewayu wątku.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-21, kod źródłowy). [Wątek może używać Agent Desktop](automation-tools.md#agent-desktop-na-innym-komputerze)
na bezpośrednio połączonym komputerze po zgodzie właściciela w wątku.
Obie strony muszą udostępniać konfigurację i obsługiwać `bot_desktop_grant_revision_v1`.
Gateway wątku pobiera bieżącą listę i przekazuje pojedyncze operacje `RunAgentTool`
do gatewaya wybranego workera. Operacja nie tworzy tam wątku.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-20, kod źródłowy). Gatewaye z `preview_link_v1` przesyłają
[podgląd wątków i zleceń botów](#osobne-połączenie-podglądu) przez osobną sesję HTTP/2.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-20, kod źródłowy). [Podgląd zleceń bota](#podgląd-zleceń-bota)
korzysta z potwierdzenia bieżącej tury przez komputer wątku.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-21, kod źródłowy). [Agent Browser i Agent Device dla bota](#agent-browser-i-agent-device-dla-bota)
działają bez wątku na połączonym komputerze. Oba gatewaye muszą obsługiwać
`bot_automation_grant_revision_v1` i udostępniać sobie konfigurację.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-21, kod źródłowy). [Agent Desktop dla bota](#zgoda-na-agent-desktop-dla-bota)
działa bezpośrednio przez `use_desktop`, bez wątku. Na drugim komputerze wymaga
bezpośredniego łącza z włączonym **Share configuration** i obsługą
`bot_desktop_grant_revision_v1` po obu stronach.
Osobna delegacja przez `start_thread` wymaga obsługi `bot_desktop_consent_v1`
po obu stronach. Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-20, kod źródłowy). Lokalne lustro uwzględnia rozmiar strony wybrany
przez klienta przy odczycie historii w tle.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-16, kod źródłowy). Pliki dołączone do odpowiedzi wymagają `question_attachments_v1` na komputerze wątku.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-13, kod źródłowy). [Konsolidacja](#konsolidacja-dodatkowego-komputera) w schemacie SQLite v22 przenosi [skompresowane zdarzenia](database-retention.md#kompresja-w-sqlite) razem z odwołaniami do obrazów i ich treścią. Kolejka kompresji pozostaje lokalna dla każdej instalacji.

Status gałęzi rozwojowej (2026-12-12). Łącze używa wspólnych [okien odbioru HTTP/2](protocol.md#transport-http2). Odbiór odpowiedzi i anulowań działa także podczas oczekiwania na zapis czasu ostatniego kontaktu.

Status (2026-12-09, kod źródłowy). Gateway przekazuje generowanie kształtu maskotki przez
bezpośrednie połączenie do domu istniejącego bota albo na komputer jawnie wybranego workera.
Generowanie z opisu używa `bot_mascot_generation_v1`, a żądanie z obrazem wymaga
`bot_mascot_reference_image_v1` po obu stronach. [Generowanie kształtu](bots.md#generowanie-kształtu-maskotki)

Status gałęzi rozwojowej (2026-12-07). Capability `owner_issue_list_v1` udostępnia
`ListIssues` przez połączenie komputerów. BFF scala strony domu lokalnego i do
czterech partnerów, a widok Issues w webie i Desktopie pokazuje je razem.
[Lista Issues](ui-api.md#lista-issues)

Status gałęzi rozwojowej (2026-12-07). Odczyt listy pull requestów projektów i
rozwiązywanie pozycji obsługuje `project_pr_list_v1` na bezpośrednim łączu i
przez jednego pośrednika z aktywną zgodą Share onward. BFF pobiera strony
z domu lokalnego i maksymalnie czterech partnerów oraz raportuje niedostępne
domy. [Kontrakt BFF](ui-api.md#lista-pull-requestów-projektów)
Widok Pull requests w webie i Desktopie podaje nazwę komputera w nagłówku
grupy, gdy to samo repozytorium wraca z kilku domów. Przy kilku domach
ostrzeżenia o źródłach mają postać „repo on komputer”. Dom offline lub bez
capability ma własne ostrzeżenie. Brak konta lub instalacji na połączonym
komputerze wskazuje ten komputer jako miejsce zarządzania dostępem. Strona PR-u
dopasowuje wiersz listy po komputerze z kwalifikowanego identyfikatora PR-u.
**Review in thread** dla PR-u z połączonego komputera wybiera workspace na tym
komputerze i wstawia adres PR-u zamiast wzmianki.
[Widok Pull requests](github.md#widok-pull-requests)

Status gałęzi rozwojowej (2026-12-07). Filtry list w wersji 2 wymagają
`project_pr_list_v2` albo `owner_issue_list_v2` na każdym domu i pośredniku
oraz `ClientCapabilities.module_list_contract_version = 2` lokalnego gatewaya.
Starszy dom w liście z kilku domów dostaje stan `unsupported` z akcją
`update_computer`. Wskazany wprost starszy dom odrzuca takie filtry.
[Federacja list modułów](#federacja-list-modułów-w-wersji-2)

Status (2026-12-06, kod źródłowy). Gdy oba bezpośrednio połączone gatewaye obsługują `bot_turn_permission_v1`, bot dostaje prośbę o uprawnienia z obserwowanej tury, którą uruchomił na drugim komputerze. Może jednorazowo zezwolić na działanie albo odmówić. Przy starszej wersji lub połączeniu przez pośrednika propozycję odpowiedzi bota zatwierdza właściciel. [Wywołania szyny](#wywołania-szyny-i-autoryzacja)

Status (2026-12-05, kod źródłowy). Odczyt dokładnego linku do pliku `./`
przez połączenie wymaga obsługi `thread_exact_file_path_v1` w domu wątku.
[Podglądy plików workspace](#podglądy-plików-workspace)

Status gałęzi rozwojowej (2026-12-04). Widoki grupujące projekty według git origin
pokazują ikonę z projektu partnera, gdy lokalny projekt nie ma własnej.
[Tożsamość projektu według git origin](#tożsamość-projektu-według-git-origin)

Status (2026-12-03, kod źródłowy). Gateway zapisuje migawkę połączonego komputera jako jedną pozycję w kolejce `WatchOverview`. Starsze klienty nadal dostają poszczególne rekordy, wysyłane w miarę odbioru strumienia. [Zsumowany widok](#zsumowany-widok)

Na gałęzi rozwojowej (2026-12-01) SQLite znajduje forki po indeksie wątku źródłowego podczas publikacji zmian. Po ponownym połączeniu workera zmiana jego metadanych odświeża każdy powiązany wątek z aktywnym zegarem replikacji raz, również gdy fork i jego źródło działają na tym samym workerze.

Na gałęzi rozwojowej (2026-12-01) podsumowanie prywatnej rozmowy zdalnego bota wykonuje jego gateway. Przeniesienie bota po podsumowaniu wymaga obsługi `bot_history_reset_v1` po stronie celu. Przenoszone są nowa historia i potwierdzenia zakończonych operacji. W trakcie podsumowywania przeniesienie czeka na ponowienie przez właściciela.
Po potwierdzeniu zdalnego podsumowania komputer, który je zlecił, usuwa poprzednią kopię czatu i pobiera nowe lustro. Inny odłączony komputer może pokazywać ostatnią odebraną historię do następnego połączenia. Jeśli klient ma już nowszy punkt synchronizacji, odczyt starego lustra czeka na powrót komputera bota.

Status (2026-12-01). Lustro czatu bota obejmuje wiadomości z jego wspólnej
rozmowy w Canopy, na Slacku, Telegramie i Discordzie. [Kanały komunikatorów botów](#kanały-komunikatorów-botów)

Status (2026-12-01). Edycja plików lub ustawień wiadomości w kolejce zdalnego wątku wymaga `queued_prompt_edit_v1` na komputerze wątku. Nowe załączniki trafiają tam wraz z odpowiadającymi im wzmiankami. Starszy komputer nadal przyjmuje dotychczasową edycję tekstu.

Status (2026-11-30). Komputery z włączonym **Share configuration** współdzielą role agentów projektu.
Na każdym workerze wspólnego projektu nowy wątek korzysta z katalogu jego gatewaya.
[Synchronizacja ról](#role-agentów-projektu)

Status (2026-11-29): edycja zakresu projektów bota na połączonym komputerze wymaga
obsługi `bot_project_scope_v1` przez jego dom. Przeniesienie bota z wybranymi
projektami zachowuje wskazania do ich komputerów i wymaga tej samej obsługi na celu.
Po konsolidacji wybór pozostaje aktywny dla projektów przeniesionych z
zachowaniem tożsamości. Projekt połączony z innym projektem wymaga ponownego
wyboru, ponieważ ma wspólną listę wątków.
[Dostęp botów do projektów](bots.md#dostęp-do-projektów)

Status (2026-11-29). W wątkach udostępnianie urządzeń Agent Device obejmuje workery jednego gatewaya. Wybór projektu lub urządzenia do udostępniania należy do gatewaya właściciela. [Urządzenia innego workera](automation-tools.md#urządzenia-innego-workera)

Status (2026-11-28). Polecenia konfigurowalnych agentów ACP należą do ich gatewaya i wskazanych workerów właściciela. Domyślny profil ACP konta lub projektu obowiązuje tylko na komputerze, na którym go wybrano. Gdy wątek ACP deleguje pracę na drugi komputer, jawnie wskazuje agenta z katalogu docelowego workera. Ten sam identyfikator profilu może tam oznaczać inne CLI. [Profile ACP](configured-acp.md)

Status (2026-11-28). Zmianę dostawcy lub profilu zatwierdza gateway komputera, na którym działa wątek. Sprawdza bieżącą sesję dostawcy i identyfikator jej przypisania. Ponowienie wysyłki zwraca potwierdzenie tej samej tury.

Aktualizacja (2026-11-28): na bezpośrednim łączu z `github_agent_access_v1` użytkownik może odczytać i zastąpić granty projektów i botów dla repozytorium na komputerze konta GitHub. Rewizję i identyfikatory sprawdza dom konta. Poświadczenia GitHub App i granty tego repozytorium pozostają poza synchronizacją konfiguracji.

Aktualizacja (2026-11-28). Źródła biblioteki z kontem GitHub zapisują tożsamość konta i repozytorium. Każdy komputer sprawdza własny dostęp do plików upstream.

Aktualizacja (2026-11-28): przy przenoszeniu bota jego biblioteka umiejętności i rewizje procedur trafiają na komputer docelowy. Szczegóły biblioteki opisuje sekcja [Umiejętności bota](bots.md#umiejętności-bota).

Aktualizacja (2026-11-28): **Move to…** wątku Claude lub Codexa kontynuuje tę samą sesję dostawcy
w nowym worktree celu, gdy obie strony to obsługują ([thread-transfers.md](thread-transfers.md)).

Aktualizacja (2026-11-27): start gatewaya i włączenie dostępu sieciowego nie zrywają łączy
nawiązanych przed otwarciem listenera, więc partner nie znika na sekundę po każdym starcie.

Aktualizacja (2026-11-26): web i desktop mogą pobrać wykrytą kopię skilla z
połączonego komputera ze wspólną konfiguracją i dodać ją do biblioteki.

Status (2026-11-26): `start_thread` tworzy samodzielny wątek w projekcie i na
workerze połączonego komputera. Dom zatwierdza workspace, wybraną instancję
i uprawnienia. Wymagana obsługa `agent_start_thread_v1` po stronie domu.
[Szyna agentów](agent-bus.md#uruchamianie-samodzielnych-wątków)

Status (2026-11-25): w zdalnym trybie desktopu Settings → Linked computers wskazuje komputer
uruchamiający gateway jako miejsce zarządzania połączeniami, także podczas awarii gatewaya.
W aplikacji webowej i desktopowej **App updates → Status** pokazuje aktualizacje Canopy na połączonych
komputerach, a **Workers → Agent CLIs** udostępnia aktualizacje CLI dostawców.

Status (2026-11-24): w web i desktopie miniatury i otwarte podglądy obrazów
pozostają stabilne po aktualizacji metadanych komputera z niezmienionym stanem połączenia.

Status (2026-11-24): reakcje na wiadomości w prywatnym czacie zapisuje dom bota.

Status (2026-11-24): na połączonym komputerze ze wspólną konfiguracją web i desktop pokazują
lokalne kopie skilli i pozwalają przenieść wybraną kopię do archiwum na tym komputerze.

Status (2026-11-24): szczegóły wątku w web i desktopie pokazują subagentów z połączonych
komputerów także wtedy, gdy rodzic i subagent pracują w różnych projektach.
Indeks wątków zachowuje powiązanie po archiwizacji subagenta.

Status (2026-11-28): bezpośrednio połączone komputery z `github_agent_access_v1` obsługują odczyt i zmianę dostępu projektów i botów do repozytorium. Token i grant pozostają na gatewayu wybranego konta GitHub. [Konta GitHub na połączonych komputerach](github.md#połączone-komputery)

Status (2026-11-28): zgłoszenia i pull requesty pod `#` wyszukuje gateway wybranego wątku lub workspace’u. Korzysta z własnego konta GitHub dla repozytorium i z przyznanych konektorów.

Status (2026-11-23): `send_message` bota bez załączników akceptuje identyfikator z przyrostkiem
własnego gatewaya. Dostęp do wątku sprawdza jego dom zgodnie z zakresem rozmowy.
Dostępność w kanałach określa [promocja wydań](release.md).

Status (2026-11-22): gateway sprawdza pochodzenie automatycznej delegacji przed
udostępnieniem tras z historią wątków. Wymiana bot↔bot z tury o ograniczonym
zakresie wymaga izolowanego przyjęcia wiadomości przez dom odbiorcy.
Konsolidacja przenosi [pamięć agentów i botów](agent-memory.md) wraz z danymi
właściciela i dostępnymi datami utworzenia notatek. Stan refleksji nawyków
pozostaje na źródle.
Ogłoszenia mDNS respektują sieci wybrane w [Network access](network-access.md).
Bieżący wygląd zapisuje klient. Połączone gatewaye zachowują synchronizację
dawnych wartości domyślnych dla zgodności ze starszymi klientami.
Dostęp connectorów dla wątków należy do projektu i synchronizuje się z kontem
connectora. Konsolidacja przenosi dostęp według zatwierdzonego wyboru konta.
Wątek uruchomiony przez bota na połączonym komputerze może wysłać mu
wiadomość także w dalszych turach bez obserwacji.
Zamrażanie rodziny wątków do przeniesienia pozwala workerowi dokończyć zapis
wątku bocznego i sprawdzenie jego kluczy obcych.

Status: opis zaimplementowanej synchronizacji (2026-11-21), w tym usypiania wątków,
blokady operacji przez łącze podczas opróżniania gatewaya i importu konsolidacji,
retencji nieopublikowanych wpisów dziennika, osobnych aktualizacji Canopy i CLI partnerów, wstrzymywania luster wyłączonego modułu, kolejności zakładek konta, kontroli dostępu między botami i wątkami przez łącze, ograniczenia czasu oczekiwania na listę botów w `list_agents` oraz przyrostowej
synchronizacji agregatów użycia z żądaną szybkością wykonania i podziałem
według aktywności i botów przez bezpośrednie
łącza, odwołania zaufania w trakcie handshake, zachowania lokalnych kanałów Slack botów i nadawców historycznych
steerów przy stronicowaniu lokalnym i offline oraz wspólnego
limitu 256 kroków automatycznej rozmowy i domyślnego
steera między rodzicem a dzieckiem, wiadomości do delegującego bota w trakcie pracy oraz deduplikacji raportów jednej tury,
retencji dziennika źródłowego i dzierżaw treści (migracja 0154) oraz postępu
przygotowania wątku negocjowanego poza historyczną listą capabilities.
Odczyt samych pytań i zgód subagenta trafia bezpośrednio do jego domu. Gateway sprawdza pochodzenie
przekierowań i raportów, spójność przenoszonych danych oraz zgodę na wysyłkę konfiguracji w trakcie
transmisji. Migracja 0182 odtwarza przekierowania z lokalnych decyzji o przeniesieniu. Dostępność w kanałach
nightly, beta i stable wynika z [wydań](release.md), nie z daty tego opisu.
Wspólna definicja instancji obejmuje ustawienia CLI Claude, Codexa i Groka.

`SetThreadSnooze` trafia do domu wątku tak jak inne akcje właściciela. Dom rozgłasza
stan uśpienia i wybudzenie razem z metadanymi wątku. Przenoszenie między komputerami
obsługującymi usypianie zachowuje stan i termin, a po przeniesieniu termin obsługuje
nowy dom. [Usypianie wątków](threads.md#usypianie)

## Kanały komunikatorów botów

Dom bota zarządza jego kontami i trasami komunikatorów. Lustro rozmowy
pokazuje właścicielowi ten sam widok wiadomości co dom, również z etykietami
źródeł zewnętrznych. Przy przeniesieniu bota konta, sekrety, trasy i tury
powiązane z komunikatorami pozostają w źródłowym gatewayu. Transfer obejmuje
wiadomości tur bota bez przypisanej trasy, w tym rozmowę właściciela w Canopy.
Aby wznowić odbiór na nowym komputerze, właściciel podłącza tam konta
w Messengers i przypisuje kanały.

Gdy bot uruchomił wątek na połączonym komputerze, `message_delegating_bot`
przesyła wiadomość zwrotną przez łącze do domu bota. Dom wątku sprawdza,
które wiadomości bota weszły do bieżącej tury. Dom bota odczytuje z pierwotnego
wywołania identyfikator rozmowy lub rutyny. Przy późniejszej turze bez własnego
źródła delegowania oba domy potwierdzają powiązanie z wywołaniem tworzącym
wątek, a bot otrzymuje wiadomość w prywatnym czacie. Obsługa tej ścieżki
wymaga aktualizacji obu domów. Niejednoznaczne źródło, odłączony rodzic lub
niedostępne łącze powodują odmowę. Przy trasie przez pośrednika również on
musi obsługiwać tę operację.

Wyłączenie Bots w domu konta zamyka nasłuch Slack. Bramka odrzuca nowe zdarzenia
także ze starego gniazda i wstrzymuje wysyłanie odpowiedzi. Wiadomości odebrane
przed wyłączeniem i oczekujące odpowiedzi pozostają w trwałym buforze. Po
włączeniu Bots nasłuch i dostarczanie wracają dla aktywnych kont i tras.
Odpowiedź już wysłana do Slack zachowuje rzeczywisty wynik dostarczenia.

## Statystyki użycia i kosztów

Capability `usage_stats_v1` pozwala bezpośrednio połączonym lokalnym gatewayom
desktopu wymieniać godzinowe agregaty przez prywatne `UsageService.GetUsageBuckets`
w `RemoteRequest`. Nie jest to publiczny RPC. Obie strony muszą ogłaszać capability;
odbiorca sprawdza deskryptor usługi, przypiętą tożsamość łącza i nadal istniejące
powiązanie właściciela z partnerem. Payload nie wybiera właściciela ani komputera
źródłowego. Capability jest dopisywane po dotychczasowych wpisach hello, aby zachować
pierwsze 32 funkcje dla starszych partnerów, którzy ignorują pole rozszerzeń.
Relay jest obecnie wykluczony, również przy ręcznie spreparowanej
kopercie przekazania; statystyki obejmują lokalny dom oraz bezpośrednich partnerów.
Dom widoczny wyłącznie przez relay pozostaje źródłem bez pokrycia i oznacza wynik
jako częściowy, dopóki filtr nie wyłączy tego komputera.

Źródło eksportuje wyłącznie własny rejestr rozliczeń: dostawcę, model, godzinę,
żądaną szybkość wykonania (`requested_service_tier`), liczniki tokenów, koszt
i rewizję. Lustra, zaimportowana historia przeniesionego
wątku, cache statystyk innych komputerów i limity kont dostawców nie są źródłem
agregacji. Dlatego połączenie A–B–C nie powoduje przekazania użycia C przez B.
Snapshoty obejmują również oszacowaną równowartość użycia według cennika API
OpenAI, jej pokrycie oraz kwotę do prezentacji: pełny koszt zgłoszony przez
providera ma pierwszeństwo przed pełnym szacunkiem tego samego licznika.
Odbiorca nie wycenia tokenów ponownie własnym cennikiem. Starszy snapshot bez
nowych pól zachowuje zgłoszone kwoty; brak estymacji pozostaje nieznany.
Starszy odbiorca pomija addytywne pola i nadal pokazuje dotychczasowy koszt zgłoszony.
Ten sam koszyk godziny, dostawcy, modelu i szybkości zawiera teraz podział według
aktywności oraz identyfikatory i nazwy botów. Suma koszyka pozostaje dostępna
dla starszych odbiorców. Nowszy odbiorca czyta starszy koszyk jako nieprzypisany.
Przy aktualizacji odbiorca ponownie pobiera snapshoty, zachowując zapisane sumy
do czasu synchronizacji, także gdy partner jest offline.
Archiwizacja, usunięcie albo przeniesienie wątku nie usuwa wcześniejszych agregatów.
Dalsza aktywność po przeniesieniu należy do gatewaya, który ją rozlicza; odtworzenie
historii nie stanowi nowego użycia.

Odbiorca zapisuje ostatni pełny stan każdego koszyka pod kluczem właściciela,
uwierzytelnionego komputera źródłowego, dostawcy, modelu, godziny i żądanej
szybkości wykonania. `default`, `fast`, `ultrafast`, natywne identyfikatory
(np. `priority`) i pusty ciąg dla nieznanej szybkości pozostają odrębnymi
koszykami; pusty ciąg nie oznacza Standard. Pole opisuje żądanie, nie potwierdza
szybkości faktycznie zastosowanej przez dostawcę. Nowa rewizja
**zastępuje** wartości; ponowiona strona nigdy nie dodaje tego samego snapshotu.
Korekta z nieznanej szybkości do znanej zachowuje nowszy zerowy snapshot starego
koszyka. Odbiorca zapisuje również takie snapshoty, aby wyzerować poprzedni wkład
bez ponownego doliczania użycia.
Koszyki, kursor partnera i informacja o pozostałych stronach zatwierdzane są
w jednej transakcji. Niedokończona synchronizacja pozostaje wynikiem częściowym,
także gdy ostatnia zapisana strona jest świeża. Restart wznawia
pobieranie od trwałego kursora; utrata połączenia zachowuje zatwierdzone dane.
Odłączenie partnera usuwa jego cache przez klucze obce do relacji komputerów.

Synchronizacja rusza w tle po handshake i ponownym połączeniu, a następnie co
30 s przy aktywnym łączu. Jeden przebieg ma termin 15 s i najwyżej 8 stron po
256 koszyków; najwyżej 2 partnerów synchronizuje się równocześnie. Dalsze strony
czekają na kolejny heartbeat, a błędy ponawiane są z backoffem od 5 s do 5 min.
Odczyt statystyk sumuje wyłącznie lokalną bazę, stosując filtry również do cache;
nie wykonuje zdalnego I/O. Źródła zachowują czas ostatniej udanej synchronizacji,
początek śledzenia i oznaczenie nieaktualności. Komputer offline pozostaje w
wynikach z ostatnio zapisanymi licznikami; brak capability nie udaje zerowego użycia.

## Dom szkiców

Szkice należą do gatewaya, z którym sparowano klienta (dom właściciela dla szkiców),
także gdy ich cel ma kwalifikowane ID zdalnego wątku. Oba urządzenia muszą korzystać
z tego samego gatewaya, aby widzieć wzajemne szkice. Lokalny magazyn jest rozdzielony
według właściciela/gatewaya lub parowania; zmiana parowania nie przenosi szkiców.
Nie replikujemy treści przez config sync, lustra wątków ani workery.

Zapis zdalnego celu sprawdza dostęp właściciela przez zwykły routing `GetThread`
lub `GetOverview`. Załączniki pozostają w domu szkicu. Przy wysłaniu zwykły routing
wiadomości przenosi je do domu wątku. Lokalne ID i rewizja szkicu są sprawdzane przed
routingiem i nie wychodzą do zdalnego gatewaya. Usunięcie zdalnego wątku czyści
szkice przez wynik `DeleteThread` i zdarzenie usunięcia w lustrze; pełna odbudowa
generacji lustra usuwa szkice celów, których już nie ma. Archiwizacja ich nie usuwa.

Settings → Diagnostics grupuje postęp luster według połączonego komputera.
Pokazuje jego nazwę z aplikacji, stan, liczbę wątków i czas ostatniej zapisanej
partii. Po rozwinięciu pobiera tylko wątki nadrabiające lub wstrzymane: tytuł,
pozostałe rekordy, rozpoznany powód i odnośnik do wątku. Gotowe wątki mają jeden
licznik. Gdy wszystkie komputery są osiągalne i zsynchronizowane, zostaje jeden
spokojny status bez listy ani zerowych liczników. Nieosiągalny komputer zachowuje
osobny status nawet przy zerowym zapisanym backlogu.

Odczyt korzysta wyłącznie z lokalnych metadanych właściciela, bez treści wiadomości,
tras, poświadczeń ani tekstu wyjątku. Widoczna strona odświeża podsumowania co 5 s;
szczegóły tylko dla rozwiniętych komputerów, po 25 wątków (limit RPC: 100).
Trwały błąd nadal zachowuje kod klasy, kod RPC i rozmiar ramki.
Szczegóły kontraktu: [UI API](ui-api.md).

Rozłączenie lokalnego workera zmienia dostępność workera, nie obecność komputera.
Obecność partnera wynika z jego własnego łącza i heartbeatów. Zmiana metadanych
workera może natomiast zwiększyć rewizję lustra i wywołać ponowną subskrypcję
historii (`reason: revision`); ten wpis sam w sobie nie oznacza zerwania łącza
komputerów. Trwały błąd treści zdarzenia nie powinien rozłączać workera
([obsługa zapisu i kwarantanny](protocol.md#dostarczanie-transkryptu-at-least-once--idempotencja)).
Sam zapis `last_seen_at` z heartbeatu workera nie zwiększa rewizji metadanych (migracja
`0223_worker_heartbeat_changes`). Żaden wątek, lustro ani obserwacja nie czyta tej kolumny z dziennika,
a każdy heartbeat kolejkował nagłówek replikacji wszystkich wątków workera i rewalidację każdej
obserwacji. Wstawienie, usunięcie i każda inna zmiana wiersza `workers` nadal ją zwiększają.

**Wyłącznie aplikacje Canopy Desktop w trybie lokalnym.** Łącze łączy dwa lub więcej
lokalnych gatewayów desktopu. Gateway serwerowy (Docker lub samodzielna binarka)
nie oferuje parowania komputerów, łącza, wykrywania LAN/mDNS, luster, wspólnej
konfiguracji, przenoszenia ani relay. Łączenie wielu gatewayów serwerowych nie jest wspierane.

Rolę gatewaya ustala sposób uruchomienia: domyślnie `server`, a kontroler desktopu
oznacza własny lokalny sidecar jako `desktop` wewnętrznym znacznikiem startowym.
Nie jest to ustawienie użytkownika. `GetClientCapabilities` zwraca `gateway_role`
i `linked_computers`; brak capability oznacza brak funkcji. Web ukrywa wejścia linkowania,
gdy serwer jej nie oferuje. W trybie „Connect to a Canopy gateway” sekcja Linked computers
pokazuje wyłącznie wskazówkę, by zarządzać połączeniami na komputerze działającym w trybie
„Run Canopy on this computer”. Gdy aplikacja rozpozna gateway serwerowy, podaje ten tryb
jako warunek dostępności funkcji.
Na gatewayu serwerowym RPC linkowania zwracają `FailedPrecondition` z komunikatem
„Linked computers are available only in the Canopy desktop app”. Network access
nadal obsługuje telefony, sparowane klienty desktopowe i workery, ale odrzuca łącza komputerów.

Istniejące na serwerze rekordy partnerów otrzymują przy starcie stan `inactive`.
Nie są usuwane: piny, trasy, lustra, konfiguracja i niedokończone przeniesienia zostają
w bazie, lecz nie są łączone, synchronizowane, udostępniane ani wznawiane przez usługi linków.
Lokalne dane domu pozostają dostępne. Start tej samej bazy przez lokalny desktop
ponownie uruchamia zwykły protokół linkowania; stan `inactive` nie odwołuje zaufania.
W dalszym opisie „gateway” oznacza lokalny gateway aplikacji desktopowej.

Status: **wszystkie etapy (1–8) zaimplementowane** (2026-11-16), w tym filtrowanie
źródłowych notice w migracji 0153. Dostępność nightly/beta/stable według
[release.md](release.md). Etap 1: tożsamość, parowanie, przypięty mTLS,
wersjonowanie, obecność i Settings → Linked computers. Etap 2: zsumowany overview i zdalne wątki
(lista, odczyt na żywo, pisanie, steer, kolejka, przerwanie, zgody i tworzenie wątku na workerze
partnera, trasowane do domu). Etap 3: trwałe lustra wątków do odczytu offline, kursor i pełna
resynchronizacja. Etap 4: wspólna konfiguracja (oznaczanie elementów, sekrety, konflikty, znaczki).
Etap 5: zdalne boty z odczytem offline oraz szyna agentów między domami (spawn, wiadomości,
pytania i raporty). Etap 6: trasy (źródło, ostatni sukces, opóźnienie) i wykrywanie już połączonych
komputerów w sieci lokalnej. Etap 7: jawne „Share onward”, jeden pośrednik, obecność pośrednia,
lustra i odwołanie dostępu. Etap 8: dwufazowe przeniesienie wątków i botów („Move to…”, „Move
everything here”) z przekierowaniami starych id. Cały stos PR-ów pozostaje draftem do scalenia naraz.
Opt-in etapu 4 zastępuje [wspólna konfiguracja](#konkretny-protokół-wspólna-konfiguracja)
(stos `feat/linked-shared-config-N`, wszystkie siedem etapów zaimplementowane).

Aktualizacja (2026-11-16): polityka konfiguracji użytkownika Claude jest zapisywana
i synchronizowana jako całość; ścieżka źródłowa pozostaje lokalna. Zachowanie
jest zaimplementowane w kodzie, a dostępność nightly/beta/stable wynika z promocji wydań.

### Narzędzia automatyzacji na połączonym komputerze

Status (2026-11-15): lokalne narzędzia automatyzacji i interaktywny Preview
wątku są zaimplementowane w kodzie; dostępność w wydaniach podlega normalnej
promocji kanałów. Ich opis: [automation-tools.md](automation-tools.md).

Worker i jego granty należą do gatewaya domu właściciela. Gdy UI wybiera workera
na połączonym komputerze, akcja jest trasowana do tego domu i wykonywana przez
jego workera po jego lokalnych kontrolach gotowości i grantów. Gateway komputera
wywołującego nie uruchamia binarki, nie wykonuje jej przez własnego workera i nie
przenosi grantu. Połączenie partnera nie daje dostępu do kluczy modelu ani do
lokalnego bridge'a MCP; niedostępny dom blokuje wykonanie.

Wątek może zarezerwować urządzenie na innym workerze zarejestrowanym w jego domu.
Konfiguracja udostępniania oraz wejście w podgląd takiej rezerwacji wymagają
klienta połączonego z tym domem. Linked computers zachowuje dotychczasową
obsługę lokalnego narzędzia w domu wątku. Połączenie dwóch gatewayów
nie rozszerza katalogu urządzeń dostępnego agentowi.

### Osobne połączenie podglądu

`WatchAgentPreview`, `SendAgentPreviewInput` i `AckAgentPreview` są trasowane według domu wątku.
Dom wyprowadza sesję z lokalnego id wątku i sprawdza właściciela, grant oraz
bieżący WorkerLink. `preview_id` i identyfikatory okien/urządzeń są nieprzezroczyste:
przechodzą bez kwalifikowania ani zamiany, także gdy mają format UUID.
Stream obrazu i wejście nie trafiają do lustra ani trwałej kolejki; bez domu
nie ma podglądu offline. Anulowanie, unlink lub odwołanie dostępu kończą stream
w domu i zwalniają pracę workera. Klient nadal używa BFF, bez bezpośredniego
adresu lub portu narzędzia partnera. Granice:
[protocol.md](protocol.md#interaktywny-podgląd-wątku).

Dwa gatewaye z `preview_link_v1` i wspólnym dodatnim protokołem obsługują te trzy RPC
wyłącznie przez `ComputerLinkService.ConnectPreview`. Dotyczy to także miniatury w rozmowie
z botem. Każdy odcinek trasy przez pośrednika negocjuje funkcję niezależnie. Odcinek
ze starszym partnerem nadal używa `Connect`. Po udanej negocjacji awaria podglądu
kończy jego wywołania bez przenoszenia obrazu na główny strumień. Synchronizacja,
heartbeat i pozostałe RPC mają własną sesję HTTP/2, kolejkę i okna kontroli przepływu.
Oba połączenia nadal korzystają z tego samego łącza sieciowego.

Pierwsze wywołanie otwiera drugą sesję mTLS pod tym samym adresem i z tymi samymi
przypiętymi certyfikatami. Łączy się zawsze inicjator głównego połączenia. Gdy pierwszy
podgląd otwiera druga strona, wysyła mu przez `Connect` pustą ramkę `preview_open`.
Odbiorca sprawdza certyfikat partnera i porównuje nagłówek `canopy-preview-link`
z losowym `LinkWelcome.preview_link_id` tego aktywnego połączenia. Odrzuca próbę użycia
sesji HTTP/2 głównego strumienia oraz drugiego równoczesnego podłączenia.
Obie strony potwierdzają gotowość ramką `preview_open` w ciągu 8 s. Potem
`ConnectPreview` przyjmuje wyłącznie żądania tych trzech metod, odpowiedzi i anulowania.
Podglądy w obu kierunkach współdzielą tę sesję. Gateway sprawdza ją co 30 s
i zamyka, gdy nie ma wywołań ani ruchu od co najmniej 30 s. Zamknięcie głównego
łącza zwalnia również jego sesję podglądu.

Podgląd korzysta ze zwykłej polityki dostępu i relay wątku. Złożona wiadomość
ma limit 2 MiB + 32 KiB; kolejka odpowiedzi mieści najwyżej dwie wiadomości
i łącznie ten sam budżet bajtów. Wolny odbiorca dostaje `DataLoss` i wymaga
ponownego otwarcia Preview, bez checkpointu ani replay.

## Cel

Każdy komputer działa samodzielnie w trybie lokalnym (własny gateway, baza, worker; [desktop.md](desktop.md)).
Połączenie komputerów to **dodatek do trybu lokalnego, nie trzeci tryb**: instalujesz Canopy na kolejnym
komputerze, wybierasz tryb lokalny, a później łączysz gatewaye, żeby o sobie wiedziały i wymieniały
wątki, boty, wiadomości i konfigurację. Tryb zdalny (desktop jako worker zewnętrznego gatewaya) zostaje
bez zmian.

Założenia:

- **Jeden użytkownik.** Wszystkie połączone komputery należą do tej samej osoby. Multi-user może przyjść
  w wersji chmurowej; tutaj nie ma kont, ról ani uprawnień per użytkownik.
- **Pełny dostęp.** Połączony komputer może wszystko, co ty na nim: czytać, pisać, uruchamiać agentów
  na jego workerach. Poziomy dostępu (np. tylko podgląd) są możliwe później, nie teraz.
- **Dowolna sieć.** LAN, internet, firmowy VPN, Tailscale — co użytkownik ma. Bezpieczeństwo nie zależy
  od sieci.

## Model: każda rzecz ma dom

Rzeczy, które coś wykonują lub mają trwały stan wykonania, należą do **jednego** gatewaya (domu).
Pozostałe komputery widzą je i działają na nich zdalnie, ale nigdy nie trzymają drugiej, edytowalnej
kopii. Dzięki temu nie ma scalania historii, a nic nie wykonuje się dwa razy.

| Rzecz | Dom | Z innego komputera |
|---|---|---|
| Wątek | gateway, na którego workerze działa | lista, odczyt, pisanie, steer, zgody, przerwanie — trasowane do domu |
| Bot (rozmowa, rutyny, przypomnienia, notatki handoff) | gateway, na którym go utworzono | rozmowa i edycja zdalnie; wykonuje się tylko u siebie |
| Harmonogramy | dom wątku albo bota | widoczne i edytowalne zdalnie |
| Worker, workspace (katalog projektu na maszynie) | swoja maszyna | można uruchomić wątek na workerze innego komputera — wątek mieszka wtedy tam |
| Konto connectora | wspólna konfiguracja konta | poświadczenia replikowane i szyfrowane kluczem każdego komputera; dostęp według wspólnego id projektu |
| Projekt | rekord na każdym komputerze; globalne id konfiguracji i wspólna tożsamość git origin w pickerach | workspace'y zachowują projekt i komputer domu; aliasy konfiguracji opisano niżej |

Tworzenie wątku na workerze komputera B z UI komputera A jest wywołaniem do B; B zostaje właścicielem.
Szyna agentów przekracza granicę tak samo: `spawn_thread` na workerze B tworzy wątek na B z rodzicem
na A, a raporty i pytania wracają przez łącze.
Jeśli agent wybierze workspace **No project** na B, subagent pracuje w katalogu
scratch tego workera. Można go otworzyć na obu komputerach w **Thread details → Subagents**
wątku nadrzędnego lub przez kartę `spawn_thread` w jego historii. Karta kieruje do domu
dziecka także przy otwieraniu starszej rozmowy. Powiązanie wynika z identyfikatora rodzica
i nie wymaga wspólnego projektu.
Przy włączonym udostępnianiu konfiguracji agent może przekazać identyfikator projektu
z `list_agents` wraz z identyfikatorem workspace’u. Komputer B rozwiązuje alias i sprawdza,
czy wskazany workspace należy do tego projektu.

### Tożsamość projektu według git origin

Picker nowego wątku scala projekty z różnych komputerów po znormalizowanym `remote.origin.url`
ich workspace'ów. Formy HTTPS, SSH i `git@host:owner/repo.git` wskazują tę samą tożsamość:
host ma małe litery, końcowy ukośnik i `.git` znikają. Ścieżka zachowuje wielkość liter;
niestandardowy port odróżnia repozytoria. Poświadczenia URL nie wchodzą do tożsamości.
Lokalne ścieżki, `file:`, URL z query/fragmentem i brak origin nie stanowią wspólnej tożsamości.

Scalenie wymaga jednego znanego origin we wszystkich workspace'ach każdego projektu.
Różne origin, brak metadanych choćby jednego workspace'u lub różne projekty z tym samym origin
na jednym gatewayu pozostają osobnymi wyborami. W ostatnim przypadku cała grupa tego origin
pozostaje rozdzielona: nie zgadujemy, do którego lokalnego projektu należy dołączyć partnera.
Istniejące jawne współdzielenie tego samego globalnego id działa jak dotychczas.

To scalenie **widoku**, bez zmiany id, ustawień, właściciela ani danych projektu w bazie.
Nazwa lokalnego projektu ma pierwszeństwo; bez lokalnego rekordu wybór jest deterministyczny po id.
Własna ikona wybranego rekordu ma pierwszeństwo. Jeśli jej brakuje, widok korzysta
z pierwszej dostępnej ikony odrębnego projektu z tej grupy. Dla replik wspólnego
projektu o tym samym globalnym id obowiązuje ikona zapisana w lokalnej kopii.
Inne nazwy są aliasami widocznymi w szczegółach wiersza i przeszukiwanymi w pickerze.
Filtr i grupy projektów w sidebarze oraz paleta poleceń korzystają z tej samej tożsamości.
Ekrany ustawień, listy wątków pojedynczego projektu, harmonogramy i przenoszenie pozostają przy
oryginalnych rekordach. Tożsamość origin nie zmienia kontraktu etapów 4 ani 8.

Worker z capability **`workspace_origin`** obsługuje nietrwałe `Command.read_workspace_origin` (**216**)
i `CommandResult.workspace_origin` (**216**). Odczytuje lokalne `remote.origin.url` katalogu workspace'u
przez process governor: bez shella, fetch i promptów, z limitem 2 s. Worker scala
równoległe odczyty i trzyma do 256 bezpiecznych wyników według ścieżki workspace'u.
Przed ponownym użyciem sprawdza tożsamość i czasy plików `.git`, `commondir`,
wspólnego `config` i `config.worktree`: zmiana origin, atomowa wymiana konfiguracji
lub zmiana worktree unieważnia wynik bez oczekiwania na TTL. Jawne zmienne zmieniające
odkrywanie repozytorium lub konfigurację Git wyłączają cache plikowy. Zakres `--local`
zachowuje dotychczasowe pomijanie include/includeIf.
Zwraca wyłącznie znormalizowaną tożsamość, nigdy surowy URL z credentialami.
Gateway pyta o workspace’y właściciela i zachowuje wynik w `project_workspaces.git_origin`
(migracja **0072_workspace_origin**).
Zmiana ścieżki czyści poprzednią tożsamość; błąd odczytu zachowuje ostatnią znaną.
Overview zwraca zapisaną tożsamość. Nową ścieżkę gateway sprawdza przy zapisie workspace’u.
Przy aktualizacjach projektów i workerów ponawia odczyt, jeśli od ostatniej próby minęło 5 minut
lub wpisu nie ma już w cache (do 500 workspace’ów).
`Workspace.git_origin` (**216**) przechodzi przez istniejący overview, aktualizacje i lustra offline.
Starszy worker nie dostaje nowej komendy. Obie wersje protokołu (`WORKER_LINK_PROTOCOL`
i `COMPUTER_LINK_PROTOCOL`) pozostają 1: pola są addytywne, a komenda jest negocjowana capability.

Testy: `packages/domain/src/projects.test.ts` (normalizacja i reguły scalania) oraz
`tests/integration/linked-projects.test.ts` (dwa gatewaye, rzeczywiste odczyty git przez WorkerHost,
tworzenie na domu wybranego workera, owner scoping, zmiana ścieżki, offline i odmowa bez kolejki
po utracie domu). Nie ma testów UI.

### Dodawanie projektu na dowolnym komputerze

Status (2026-11-29): web i desktop pomijają wybór workera przy dodawaniu projektu, gdy bieżące overview
potwierdza, że jedyny zarejestrowany worker jest dostępny. Liczba obejmuje workery offline. Przy braku
pełnej listy (np. dla połączonych komputerów) lub gdy jedyny worker jest offline, pozostaje dotychczasowy przepływ.

Z komputera A można dodać projekt na workerze komputera B. Dialog „Add project” (polecenie palety
i przycisk w widoku Projects) prowadzi przez worker (wszystkie komputery, ten komputer pierwszy,
offline wyłączone z powodem), źródło i katalog. Źródła: **New project** (nowy katalog z `git init`),
**Existing directory**, **Git URL** i **GitHub repository** (`owner/repo` →
`https://github.com/owner/repo.git`). Przeglądarka katalogów ma pole ścieżki (`~/GIT/pin`): część do
ostatniego separatora to katalog, reszta filtruje wpisy; `/` wchodzi głębiej, `..` cofa, strzałki
wybierają, Enter otwiera wybrany wpis, a bez wybranego wpisu (oraz zawsze z Mod+Enter) wykonuje akcję.
Klon i nowy projekt wybierają w tej samej przeglądarce katalog nadrzędny, a ostatni segment to nazwa.
Każdy krok ma w nagłówku widoczny przycisk akcji z `↵` (np. **Continue**, **Clone project**),
klikalne **Close** i powrót **Back**, gdy dostępny. Niepoprawne dane wyłączają akcję z powodem w tooltipie,
a praca zastępuje `↵` spinnerem bez zmiany szerokości przycisku. Pola ustępują miejsca
przyciskom na wąskim ekranie; cele dotykowe mają co najmniej 44 px.

`GatewayService.AddProject` jest na liście `SERVED`: kwalifikowany `worker_id` trasuje wywołanie
do domu workera (etap 2), a dom wykonuje je własnym handlerem jako właściciel. Limit trasowanego
wywołania to 61 min (zamiast 30 s), bo klon czeka na git. Nic nie jest kolejkowane: offline worker
albo niedostępny partner daje natychmiastowy błąd. Dom:

1. sprawdza, że worker należy do właściciela i jest online;
2. dla istniejącego katalogu potwierdza go przez `ListDirectory`, dla nowego wysyła worker
   `Command.init_repository` (**217**) albo `Command.clone_repository` (**218**); wynik w istniejącym
   `CommandResult.directory_path` (6);
3. czyta origin przez `read_workspace_origin` (216);
4. katalog, który już jest workspace'em na tym workerze, daje błąd „This directory is already in …”;
5. dołącza workspace do **jedynego** projektu domu, którego wszystkie workspace'y mają ten origin
   (ta sama reguła co scalanie pickerów); przy braku albo niejednoznaczności tworzy projekt o nazwie katalogu.

Projekt partnera o tym samym origin nie jest dołączany po stronie domu: workspace musi należeć do
rekordu na swoim komputerze. Widok i tak scala oba rekordy po origin. Zgodnie z modelem etapu 4
nowy rekord jest zwykłym lokalnym projektem; jawne współdzielenie i wspólne id pozostają osobną
decyzją, a późniejsza synchronizacja projektów jako wspólnych elementów nie zmienia tego wywołania.

Worker ogłasza capability **`project_sources`**; gateway zapisuje ją jako `Worker.project_sources` (**805**),
a UI wyłącza źródła tworzące katalog dla starszego workera („Update Canopy on … to use this”).
Komendy są nietrwałe (bez outboxa i journala, `NOT_REMEMBERED`). Nowy katalog jest zawsze jednym
segmentem (bez `/`, `\`, `.`, `..`) w istniejącym, bezwzględnym katalogu nadrzędnym po `realpath`.
Worker tworzy go sam (`mkdir` zawodzi, jeśli istnieje, także jako symlink), więc sprzątanie po
nieudanym git usuwa wyłącznie jego własny katalog. Git biegnie przez process governor (rodzaj `git`):
`git init` z limitem 15 s, `git clone --progress -- <url> <nazwa>` z limitem 2 min bez postępu
i 60 min łącznie, bez shella i promptów,
z `GIT_ALLOW_PROTOCOL=https:http:ssh:git:file` (bez `ext::` i `fd::`). Istniejący katalog podlega tym
samym regułom co `ListDirectory` (ścieżka bezwzględna, istniejący katalog, uprawnienia użytkownika OS
workera); przeglądarka startuje w katalogu domowym workera.

Nowy worker ogłasza dodatkowo `git_clone_progress_v1` (`Worker.clone_progress`, 809).
Web/desktop i mobile pokazują w obu przepływach klonowania (projekt i workspace) fazę, procent,
transfer i szybkość, pasek postępu oraz rozwijany log Git. Pole logu ma stałą wysokość,
automatyczne przewijanie i zarezerwowane miejsce na scrollbar; napływ linii nie przesuwa kontrolek.
Błąd zachowuje log oraz **Retry**. **Cancel** przerywa strumień i kończy git na workerze,
razem z jego procesami potomnymi, po czym sprząta częściowy katalog. Starszy worker zachowuje
nieoznaczony postęp bez Cancel; nie otrzymuje nieobsługiwanych komend.

`GatewayService.CloneProject(AddProjectRequest)` opakowuje tę samą walidację i zapis co `AddProject`.
Strumień `CloneProjectUpdate` niesie nietrwały `CloneProgress`, a na końcu `AddProjectResponse`.
Metoda jest w `SERVED`, oba gatewaye negocjują `git_clone_progress_v1`; kwalifikowany `worker_id`
prowadzi postęp i anulowanie do domu workera. Reguły właściciela, aliasów projektu i Share configuration
są identyczne dla unary i streamingu. Starszy partner nie ogłasza nowego pola workera, więc UI używa
dotychczasowego `AddProject`. Przepływ **Copy workspace** przenosi pliki i nie klonuje z remote.

Poświadczenia: URL z danymi logowania (`https://user:token@…`) jest odrzucany, zanim trafi do git,
`.git/config` albo logów; błędy git zastępują URL-e znacznikiem `[remote URL]`. Klon używa własnego
logowania git komputera workera (credential helper, klucze SSH). Konto GitHub z widoku Connectors
**nie** jest używane do klonowania: poświadczenia zostają w gatewayu i nie trafiają na workery.
Prywatne repozytorium wymaga więc dostępu git na komputerze workera; UI mówi to przy polu URL.

Testy: `tests/integration/add-project.test.ts` (dwa gatewaye, rzeczywisty WorkerHost na B: listowanie,
istniejący katalog, klon z lokalnego bare repo przez `file://`, `git init`, dołączenie po origin,
odmowa ścieżek względnych, `..`, symlinku i istniejącej nazwy, URL z poświadczeniami, cudzy worker
i worker offline bez kolejki). Bez testów UI.

`clone-progress.test.ts` sprawdza rzeczywisty kanał gRPC z lokalnym bare repo i fixture Git:
kolejność i throttling, stall, Cancel i zabijanie potomków, sprzątanie, brak credentiali,
starszego workera, retry i właściciela. `clone-progress-linked.test.ts` sprawdza postęp
i anulowanie między dwoma gatewayami. Każdy plik uruchamiamy oddzielnie.

### Workspace istniejącego projektu na kolejnym workerze

Projects → projekt → **Workspaces** (mobile: Settings → Projects) pokazuje jedną zwartą listę: stan, nazwę workera,
komputer i system, ścieżkę z obciętym środkiem oraz menu **Edit path / Remove workspace**.
Pełną ścieżkę można zaznaczyć lub skopiować; niedostępny worker pozostaje przygaszony z opisem stanu.
Usunięcie wymaga potwierdzenia i nie usuwa plików ani katalogów istniejących wątków.

**Add workspace** prowadzi przez worker (także połączonego komputera), źródło i katalog.
Workery już przypisane do projektu mają stan **Already added**, a niedostępne są wyłączone.
Źródła to **Existing directory** oraz **Clone repository**. Mobile używa tego samego przepływu w arkuszu.
Klon podpowiada edytowalny URL `origin` istniejącego workspace'u, nazwę jego katalogu i katalog nadrzędny
innego projektu na docelowym workerze (albo jego home). Klon kończy się po najwyżej 5 min; błędy i postęp
są widoczne w dialogu. Po sukcesie workspace pojawia się na liście i w wyborze workera nowego wątku.
Źródło **Copy from …** kopiuje całe repozytorium istniejącego workspace'u także
przez połączone komputery. Wybór dotyczy tylko ignorowanych plików lokalnych,
bez zależności i wyniku builda. Sekrety, limity i trwałość:
[workspace-copy.md](workspace-copy.md).
Web używa tego samego nagłówka kroków co **Add project**, także dla wyboru plików
i potwierdzenia sekretów. Mobile ma jawne przyciski akcji w formularzach i arkuszu kopiowania.

`AddProject.project_id` (5) jawnie wskazuje istniejący projekt właściciela. Gateway sprawdza projekt,
workera i brak workspace'u na tym workerze **przed** operacją na dysku. Wspólny projekt przechodzi
przez istniejące aliasy konfiguracji do lokalnego rekordu domu workera. Dodanie workspace'u lokalnego
projektu na drugim komputerze wymaga **Share configuration** po obu stronach łącza; bez niego projekty
mają osobne rekordy, a żądanie jest odrzucane przed operacją na dysku z instrukcją włączenia tej opcji.
Łącze wymaga capability
`project_workspaces`, aby starszy gateway nie zignorował jawnego projektu. Utrata łącza nie kolejkuje klonu.

`GetWorkspaceCloneSource(workspace_id)` odczytuje origin na workerze workspace'u właściciela przez
istniejące `read_workspace_origin` z `include_clone_url` (2), tylko przy capability `workspace_clone_source`.
Odpowiedź `workspace_clone_url` (220) jest nietrwała, bez wpisu do overview, lustra ani bazy.
URL z hasłem, poświadczeniami HTTP, query lub fragmentem daje pustą podpowiedź. Użytkownik może wpisać
URL sam; zarówno gateway, jak i worker sprawdzają bezpieczeństwo przed klonem. Wersje protokołów bez zmian.

Po błędzie autoryzacji komunikat wskazuje docelowy worker: **Sign in to Git on <worker> (SSH key or
credential helper), then retry.** Klon korzysta wyłącznie z jego własnych kluczy SSH i credential helpera.
Przyszła integracja z GitHub App może udostępnić fetch przez proxy gatewaya, gdzie token nigdy nie opuszcza
gatewaya. Nie jest to część obecnego klonowania; tokeny connectorów nie trafiają na workery.

Testy: `tests/integration/project-workspaces.test.ts` — rzeczywiste workery lokalne i połączone,
klon z lokalnego bare repo, origin, uruchomienie nowych wątków, duplikaty, owner scoping,
sprzątanie błędnego klonu, błąd logowania i bezpieczeństwo ścieżek. Bez testów UI.

## Dostępność: bez kolejkowania

Gdy komputer jest niedostępny, **nie da się do niego nic wysłać**. Powód znamy tylko wtedy,
gdy wcześniej go ogłosił. Wiadomości nie czekają w kolejce wychodzącej.

- Stan partnera: **Connected**, **Updating…**, **Restarting…**, **Offline since …**,
  **Asleep since …** albo **Unreachable since …**, według reguł obecności poniżej.
- Wątki i boty niedostępnego komputera zostają na liście jako przygaszone wiersze, bez pigułki komputera.
  „Read-only” i powód pozostają dostępne dla czytnika ekranu. Wiersze
  wątków zachowują zwykły czas aktywności, bez powtarzania „Last seen”. Da się w nie
  wejść i czytać wszystko, co było zsynchronizowane do chwili rozłączenia. Composer, zgody i akcje są
  zablokowane z wyjaśnieniem.
- Agent, który próbuje sięgnąć do niedostępnego komputera (np. `send_message` do jego wątku), dostaje
  czytelny błąd, nie zawieszenie.
- Po ponownym połączeniu wszystko synchronizuje się od miejsca przerwania.

## Synchronizacja (lustra tylko do odczytu)

Ręczna kolejność sidebara jest metadanymi wątku w jego domu
(`Thread.sidebar_order_key`), a czas ostatniej odpowiedzi to `last_reply_at`.
Oba pola przechodzą istniejącą projekcją i dziennikiem przyrostów; ruch jednego
wątku nie wysyła pełnego snapshotu historii ani listy. Na innym komputerze
kolejność domu jest tylko do odczytu. W Custom każdy dom stanowi osobny zakres
(lokalny pierwszy); nie można przeciągać wątków pomiędzy domami.
Wybór trybu sortowania pozostaje preferencją urządzenia, poza config sync.

### Panel wątku i archiwum

Panel wątku używa `GetThreadPanel` z capability `remote_thread_panel_v1`.
Dom sprawdza właściciela wątku i zwraca oddzielne DTO: nazwę connectora,
etykietę konta, status oraz metadane dostępu projektu, bez URL-i, nagłówków,
diagnoz konta i poświadczeń. Lista do zarządzania obejmuje także konta bez grantu;
zwykła sekcja pokazuje konta dostępne w projekcie wątku.

`SetThreadConnectorGrant` wraca do domu niezależnie od Share configuration.
Do zapisu oba komputery wymagają capability `project_connector_access_v1`
oraz żądania z `project_scope=true`. Dom sprawdza właściciela wątku, projektu
i konta oraz rewizję konta, blokuje konto i zmienia grant projektu. Zmiana dotyczy
jego wątków na wszystkich workerach. Zmiany All projects wykonuje się w
widoku Connectors. Wykonanie narzędzia sprawdza aktualny grant i politykę zgód
w gatewayu domu.

Harmonogramy tworzymy, edytujemy i anulujemy istniejącymi RPC trasowanymi do domu.
`computer_thread_panels` przechowuje wyłącznie ostatnią poprawną odpowiedź panelu
do odczytu offline, także po restarcie. Nie stanowi źródła dla planisty ani
autoryzacji. Niedostępny dom lub sam odczyt panelu zwraca cache z `stale`;
brak cache także ustawia `unavailable`. Starszy dom zachowuje widoczne sekcje
z informacją o niedostępnych danych. Odmowa dostępu usuwa cache; unlink usuwa go
kaskadowo. Web i mobile wyłączają mutacje przy nieaktualnych danych.

Archiwum obejmuje lokalne wątki i zatwierdzone metadane luster wszystkich
widocznych domów. Licznik, wyszukiwanie, filtr projektu i strony stosują te same
reguły: bez cudzych właścicieli, usuniętych wątków, archiwalnych projektów
i podwójnego liczenia dzieci z widocznym rodzicem. Lokalny odczyt pozostaje
stronicowany w SQL; partnerzy nie są odpytywani po sieci. Identyfikatory partnera
zachowują kwalifikację domu, a wspólne projekty przechodzą przez aliasy.
Kursor obejmuje właściciela, filtry i dokładny czas archiwizacji z mikrosekundami.
Różnica dawnych liczników wynikała z celowego ograniczenia archiwum do własnej
bazy każdego komputera; po synchronizacji oba liczniki pokazują sumę widocznych
wątków, także gdy drugi dom jest offline.

Dom publikuje dziennik zmian swoich rzeczy (wątki, itemy osi czasu, tury, kolejki, boty i ich
wiadomości, statusy). Partnerzy trzymają **lustro**: osobne tabele z `origin_node_id`, tylko do odczytu,
aktualizowane subskrypcją od kursora. Po rozłączeniu wznowienie od zapamiętanego kursora; gdy kursor jest
za stary — pełna resynchronizacja tej rzeczy. Skala jest osobista, więc domyślnie lustro obejmuje
pełne osie czasu (limit retencji jako późniejsza opcja).

Pisanie nigdy nie dotyka lustra: każda akcja na cudzej rzeczy to wywołanie do domu, a efekt wraca
dziennikiem zmian, tak jak dziś strumień do przeglądarki.

## Konfiguracja

Połączone komputery działają jak jedno konto z wieloma workerami. Każdy komputer zachowuje własny
gateway, bazę i klucz sekretów, ale **konfiguracja konta jest wspólna**: każdy gateway trzyma tę samą
replikowaną wersję i każdy może ją zmienić. Nie ma przełącznika „Share with linked computers”.
Wspólne jest wszystko, co nie opisuje konkretnej maszyny. Szczegóły:
[konkretny protokół](#konkretny-protokół-wspólna-konfiguracja).

| Zakres | Co obejmuje | Kto zapisuje |
|---|---|---|
| **Wspólne** (domyślnie) | ustawienia konta (dawne domyślne wartości wyglądu, ogólne, kompozytor, domyślne ustawienia wątków bez workspace'u, generowanie tekstu, strefa, sidebar, domyślna częstotliwość sprawdzania CLI), instancje providerów (nazwa, rodzaj, endpoint, proxy, klucz, zmienne, kolor, modele, ustawienia CLI), proxy, projekty jako tożsamość i ich ustawienia, polityka worktree, biblioteka środowiska agentów (instrukcje, skille, pluginy, marketplace'y), connectory, ich konta, dostęp projektu i aplikacje OAuth | każdy komputer; wersja per pole |
| **Komputer** | ścieżki CLI i katalogi domowe instancji, lokalizacja worktree, adresy, porty i dostęp sieciowy, łącza komputerów, sparowane telefony i klienty desktopu, enrollment workerów i klucze SSH, kanał aktualizacji, ustawienia powłoki desktopu, układ paneli i szerokość sidebara | tylko ten komputer |
| **Worker** | nazwa, tagi, włączenie i nadpisania instancji na workerze, logowania natywne, workspace'y, worktree, nadpisanie częstotliwości sprawdzania CLI, ustawienia worktree workera | tylko dom workera; inne komputery widzą kopię i edytują przez wywołanie do domu |
| **Urządzenie** | preferencje „This device” w przeglądarce lub aplikacji (localStorage) | ta przeglądarka; nigdy w bazie |

Rzeczy wykonawcze (wątki, boty z konfiguracją i rutynami, harmonogramy, sekrety wątków) nadal mają
jeden dom ([model](#model-każda-rzecz-ma-dom)). Każdy komputer je widzi i edytuje zdalnie,
ale nie są replikowane jako druga edytowalna kopia: kopia offline byłaby ukrytą kolejką pracy.

- **Edycja wszędzie.** Wersje są per pole z hybrydowym zegarem logicznym i informacją o intencji
  edycji. Nietknięte wartości startowe ustępują skonfigurowanym. Sprzeczne równoległe zmiany
  ustawień konta, instancji i proxy czekają na jawny wybór w Linked computers; pozostałe rekordy
  zachowują regułę późniejszej zmiany i historię z akcją „Restore”.
- **Per łącze** można wyłączyć Share configuration (np. dla komputera służbowego). Konfiguracja przechodzi
  tylko łączami z włączonym udostępnianiem, także pośrednio; po wyłączeniu obie strony zachowują swoją kopię.
- **Ustawienia workera** zapisuje wyłącznie gateway jego domu. Edycja z innego komputera to
  wywołanie do domu, jak przy zdalnych wątkach. Gdy dom jest niedostępny, zmiana jest odrzucana
  od razu z powodem z obecności; ostatnia znana wartość pozostaje do odczytu.
  Dotyczy to również [nadpisania ustawień CLI](worker-config.md#ustawienia-cli-zapisane-w-canopy).
- **Sekrety** (klucze instancji i proxy, zmienne sekretne, tokeny connectorów, aplikacje OAuth)
  przechodzą wyłącznie przypiętym łączem mTLS. Odbiorca szyfruje je własnym kluczem. Nie trafiają
  do przeglądarek, modeli, logów ani workerów innych niż te, które ich używają na swoim komputerze.
- **UI jest ciche.** Wspólne ustawienia nie mają znaczka. Znaczek „This computer” mają tylko
  ustawienia komputera, a ustawienia workera pokazują nazwę workera i jego komputera.

## Tożsamość, parowanie, bezpieczeństwo

- Każdy gateway przy pierwszym starcie tworzy parę kluczy węzła (ECDSA P-256 dla zgodności TLS) przechowywaną jak inne sekrety.
  Id węzła = odcisk klucza; nazwa wyświetlana edytowalna.
- **Parowanie:** na A „Link computer” → jednorazowy kod (krótko ważny) plus adresy A; na B wpisujesz adres
  i kod. Strony wymieniają klucze publiczne i je przypinają. Kod działa raz, z limitem prób.
- **Łącze:** gRPC po HTTP/2 z wzajemnym TLS na certyfikatach powiązanych z przypiętymi kluczami węzłów —
  szyfrowane i uwierzytelnione także w sieci publicznej. Rozłączenie = odwołanie klucza partnera.
- **Protokół wersjonowany** (konieczne): w handshake wersja i lista funkcji. Drobne różnice działają dalej
  (funkcje negocjowane), niezgodność daje jasny stan „Laptop B needs an update” zamiast cichych błędów.
  Migracje baz są niezależne per komputer.

## Trasy (adresy) i wykrywanie w sieci lokalnej

Partner ma listę tras: adres, źródło (ręczna, wykryta w LAN, ogłoszona przez partnera), ostatni sukces,
opóźnienie. Łączenie próbuje tras w kolejności ostatniego sukcesu.

Wykrywanie w LAN **dotyczy tylko już połączonych komputerów**: gdy oba znajdą się w tej samej podsieci,
wykrywają się, wykonują test połączenia i zapisują nową trasę automatycznie. To tylko nowa droga między
komputerami, które już sobie ufają. Ogłoszenie w sieci (mDNS) zawiera wyłącznie nieprzezroczysty,
rotowany identyfikator wyliczany z sekretu łącza, więc obcy w sieci (kawiarnia) nie rozpoznają ani
aplikacji, ani komputera. Wykrywanie jest konfigurowalne (domyślnie włączone).

## Udostępnianie dalej (przechodniość)

Połączenia nie są automatycznie przechodnie. Przykład: komputer służbowy **W** ↔ prywatny **P1** ↔ prywatny
**P2**. Na P1 przy każdym partnerze ustawiasz, których innych partnerów mu udostępnia („Share onward”):
np. W widzi P2 albo nie. Pierwsza wersja trasuje ruch W↔P2 **przez P1** (P1 ufa obu i jest twój);
bezpośrednie połączenie W↔P2 po „przedstawieniu” przez P1 to późniejsza optymalizacja. Odznaczenie
na P1 natychmiast odbiera W dostęp do P2. Gdy P1 jest offline, udostępnione przez niego komputery są dla W
niedostępne (z czytelnym powodem).

## Rozłączenie i przeniesienie

- **Rozłączenie komputera:** na pozostałych znika wszystko, co go dotyczyło (lustra wątków i botów, trasy,
  klucz). Na samym komputerze dane zostają nietknięte. Powiązania przez granicę (np. wątek-dziecko na
  innym komputerze) stają się odłączonymi odwołaniami.
- **Przeniesienie („Move to…”)** bota, wątku, wybranych rzeczy albo wszystkiego — np. przy wymianie
  laptopa na nowy, już połączony. Docelowy komputer importuje pełny stan i staje się domem; źródło
  zostawia przekierowanie, a lustra aktualizują właściciela. Operacja dwufazowa, odporna na zerwanie.
  - Bot: rozmowa, rutyny, przypomnienia, notatki handoff; konta connectorów trzeba autoryzować na nowym
    komputerze (UI to pokazuje).
  - Wątek: historia przechodzi, ale sesja CLI i pliki są lokalne dla maszyny — kontynuacja na workerze
    celu z notatką przekazania (jak [handoff botów](bots.md)) w workspace tego projektu na nowej maszynie.
  - Szczegóły i decyzje: [konkretny protokół etapu 8](#konkretny-protokół-etapu-8).

## Aplikacja mobilna i przeglądarka

Telefon i przeglądarka łączą się z jednym gatewayem i widzą przez niego wszystkie połączone komputery
(zsumowany widok), bez osobnego parowania z każdym.
**Settings → App updates** pozwala też zaktualizować aplikację komputera, z którym klient
łączy się bezpośrednio. Jego gateway przekazuje potwierdzone żądanie właściciela
do własnego kanału desktopu; nie tworzy połączenia komputera z samym sobą.
Akcje partnerów nadal przechodzą przez bezpośrednie, sparowane łącza. Zasady
potwierdzenia, starszych wersji i odzyskania połączenia opisuje [updates.md](updates.md).

## UI (szkic)

- Settings → **Linked computers**: lista z nazwą, stanem, trasami i wersją; „Link computer”; przy partnerze
  „Share onward”, „Move to…”, „Unlink”.
- Sidebar: wiersze wątków i botów bez pigułki komputera, przygaszone przy niedostępności.
  Nagłówki również nie powtarzają pigułki; zachowują dostępny opis „Read-only. {reason}”.
  Nazwa komputera zostaje w szczegółach i widokach wyboru miejsca wykonania.
- Status niedostępnego komputera w pasku nad composerem, obok celu i subagentów; bez bannera u góry.
  Krótki stan, „read only” i czas zmiany obecności; szczegóły pod ikoną informacji, dostępne także dotknięciem.
  „Last seen” zostaje przy samym komputerze w ustawieniach; stan „needs an update”.
- Ustawienia wspólne bez znaczka; znaczek „This computer” tylko przy ustawieniach komputera,
  a nazwa workera z komputerem przy ustawieniach workera ([UI](#ui-wspólnej-konfiguracji)).
- Kompozytor: jeden wiersz projektu na wspólny origin i jeden **No project**. Bez znaczków komputerów
  i podpisów per komputer przy projektach. Picker workera scala workery wszystkich komputerów w płaską listę;
  jego przycisk pokazuje samą nazwę workera. Komputer jest w tooltipie, a sufiks rozróżnia powtarzające się nazwy.
  Dla projektu pokazuje tylko workery z workspace'em tego
  projektu, a dla No project wszystkie workery (brak katalogu scratch oznacza wybór wyłączony).
  Offline pozostaje Offline; nieosiągalny dom pokazuje ogłoszony stan (np. Asleep since …) lub Unreachable,
  z rzeczywistym powodem obecności w szczegółach.
  Wysyłanie wymaga osiągalnego domu i workera online. Wybór workspace'u workera przekazuje oryginalne
  `workspace.project_id` i id workspace'u do istniejącej ścieżki zdalnego tworzenia wątku.

## Etapy

1. Tożsamość węzła, parowanie, łącze (mTLS, wersjonowanie), stan obecności, Settings → Linked computers.
2. Zsumowany overview i zdalne wątki: lista, odczyt na żywo, pisanie/steer/zgody trasowane do domu,
   tworzenie wątku na workerze partnera.
3. Lustra osi czasu: odczyt offline, wznowienie od kursora, pełna resynchronizacja.
4. Wspólna konfiguracja: oznaczanie elementów, sekrety, konflikty, znaczki wspólne/lokalne w UI
   (zastąpione przez [wspólną konfigurację](#konkretny-protokół-wspólna-konfiguracja)).
5. Boty i szyna agentów przez granicę (rozmowa, bot↔bot, `spawn_thread`, raporty).
6. Wykrywanie tras w LAN.
7. Udostępnianie dalej z trasowaniem przez pośrednika.
8. Przeniesienie rzeczy między komputerami.

Każdy etap z testami integracyjnymi gateway↔gateway (etapy 1–6: dwa gatewaye i bazy;
etapy 7–8: trzy niezależne gatewaye i bazy); bez testów UI.

## Konkretny protokół etapu 1

Implementacja: `apps/gateway/src/computers/{identity,store,transport,runtime}.ts` z portem hosta `computers/ports.ts` ([usługi domenowe](architecture.md#zasady-zależności)), migracja
**0048_linked_computers**, kontrakty `proto/canopy/link/v1/link.proto` i
`proto/canopy/ui/v1/computers.proto`. Każdy gateway zachowuje własną bazę i klucz sekretów.
To nadal dodatek do lokalnego trybu desktopu. Nie dodaje agregacji, luster, zdalnych akcji ani kolejek.

### Tożsamość i certyfikaty

Gateway tworzy ECDSA P-256 przez WebCrypto i samopodpisany X.509 przez przypięty pakiet
`@peculiar/x509`. Id węzła to SHA-256 DER SPKI klucza publicznego; fingerprint w UI i kodzie
to SHA-256 całego DER certyfikatu. Domyślna nazwa pochodzi z `hostname()`. Prywatny PKCS#8
jest zapisany wyłącznie jako envelope AES-256-GCM istniejącego `CANOPY_SECRETS_KEY`.
Nie trafia do proto, BFF, workera, przeglądarki, argv ani logów.

Certyfikat jest ważny 20 lat, z minutą tolerancji przy utworzeniu. Nie ma automatycznej
rotacji zaufania ani cichego odnowienia certyfikatu: zmiana certyfikatu wymaga ponownego
parowania. Zmiana klucza zmienia też id węzła. Aktualizacja, restart i reinstalacja aplikacji
z zachowaniem danych używają tej samej tożsamości: certyfikat i zaszyfrowany klucz są
w `computer_identity`, a baza i `secrets.enc` pozostają we wspólnym katalogu danych Canopy.
Zablokowany magazyn kluczy lub błąd odszyfrowania zatrzymuje start; nie generuje zastępczej
tożsamości. Dopiero usunięcie danych lub jawna rotacja wymaga nowego parowania.
Ponowne parowanie tego samego węzła jawnie zastępuje pin i zamyka stare strumienie.

Reconnect rozróżnia wynik lokalnego sprawdzenia TLS od odpowiedzi RPC. Samo
`Unauthenticated`, błędna ważność certyfikatu albo niedostępny partner nie oznacza zmiany
tożsamości. Stan `pairing_required` wymaga dwóch kolejnych pełnych prób, w których ta sama
trasa ręczna dowodzi posiadania tego samego innego, ważnego samopodpisanego certyfikatu.
Próby sprawdzają też pozostałe trasy; zgodny pin na dowolnej trasie lub gotowe łącze
przychodzące wyklucza taki werdykt. Zmiana trasy nie zmienia źródła zaufania.
Pin nigdy nie jest automatycznie nadpisywany. Udany handshake ze starym pinem automatycznie
kasuje również utrwalony, nieaktualny stan `pairing_required`. Potwierdzona zmiana pokazuje
„{name}'s identity changed. Pair again to trust it.”, również w aktualizacjach i powodach
niedostępności; nie obiecuje wtedy samoistnego odzyskania zaufania.

### Listener i sieć

Listener łącza jest częścią [dostępu sieciowego](network-access.md): jeden przełącznik w Settings →
Network access („Let phones and other computers connect”) uruchamia port TLS z wyborem
**Allowed networks**, a połączenia z certyfikatem klienta trafiają do `ComputerLinkService`.
Port jest wybierany raz i
zapisany w bazie (`network_access`), adresy są wykrywane i odświeżane, dodatkowe nazwy hostów dodaje się
w UI; serwer w kontenerze może ustalić port przez `CANOPY_NETWORK_PORT`. Dawne `CANOPY_LINK_HOST`,
`CANOPY_LINK_PORT`, `CANOPY_LINK_ADDRESSES`, desktopowe `computer-link.json` i wybór interfejsu
zniknęły. BFF i główny gRPC pozostają na swoich portach loopback. Wyłączenie dostępu nie
odwołuje partnerów ani nie zamyka niezależnych połączeń wychodzących. Zmiana adresu komputera jest
ogłaszana partnerom łączem; przy zmianie wszystkich tras obu stron jednocześnie potrzebna jest trasa
ręczna albo wykrywanie LAN (etap 6).

TLS co najmniej 1.3, HTTP/2 gRPC. Ruch nie przechodzi przez TLS-terminujący proxy: proxy musi
przekazywać TCP/TLS bez zakończenia sesji. VPN/Tailscale są wyłącznie trasą, nie źródłem zaufania.
Klient zastępuje systemowe CA dokładnym certyfikatem partnera i sprawdza jego pełny fingerprint
zamiast nazwy DNS. Odrzuca także certyfikat potomny podpisany przypiętym kluczem: pin dotyczy
dokładnego certyfikatu, nie dowolnego łańcucha. Serwer żąda certyfikatu klienta; TLS sprawdza
posiadanie klucza, a aplikacja sprawdza samopodpis, ważność i pin przed dopuszczeniem `Connect`.
Listener nie wystawia UI, WorkerLink, enrollment ani UpdateService.

### Parowanie bez niezaufanego pierwszego żądania

1. BFF z service tokenem wywołuje `CreateComputerPairing`. Nowy kod odwołuje poprzedni.
   Kod to fingerprint A (64 hex) + 128 losowych bitów (32 hex), pogrupowane po osiem znaków.
   Jest przeznaczony do kopiowania. Dzięki zawartemu pinowi krótki PIN ani zaufanie do sieci
   nie są potrzebne. Ważność wynosi 10 minut; baza przechowuje tylko SHA-256 części losowej.
2. B wpisuje adres A i kod. Wstępny handshake TLS pobiera publiczny certyfikat i porównuje go
   z fingerprintem z kodu. **Nie wysyła żądania HTTP ani sekretu**. Zły certyfikat kończy próbę.
3. B otwiera osobne, już przypięte połączenie mTLS i wywołuje `ComputerLinkService.Pair`:
   `PairRequest {secret, hello}`. A wiąże `hello.node_id` z rzeczywistym certyfikatem klienta.
   Nie przyjmuje certyfikatu ani klucza od klienta w treści wiadomości.
4. Transakcja A atomowo zużywa zaproszenie i zapisuje partnera. `PairResponse {hello}` opisuje A;
   B zapisuje A z certyfikatu już zweryfikowanej sesji. UI obu stron pozwala porównać fingerprinty.
   Utrata odpowiedzi/awaria między zapisami wymaga nowego kodu, jak enrollment workera.
5. Wszystkie próby wymiany zużywają trwały globalny budżet 30/min i budżet 10 prób aktywnego kodu,
   także po restarcie procesu. Nie zależą od IP ani nagłówków proxy. Expiry, revoke i replay są
   sprawdzane w transakcji według czasu DB po uzyskaniu blokad. Zamknięcie okna odwołuje kod;
   po odświeżeniu przeglądarki sekret nie jest ponownie dostępny i wygasa sam.

Tylko `Pair` przyjmuje nowy samopodpisany certyfikat. `Connect` wymaga dokładnego pinu;
poprawny certyfikat systemowego CA lub innego Canopy nie wystarcza. Zarządzanie jest owner-scoped
i dostępne wyłącznie BFF z service tokenem, bez tokenów telefonów i bez dostępu dla modeli.

### Strumień i zgodność

`canopy.link.v1.ComputerLinkService.Connect` to dwukierunkowy strumień `LinkFrame` z typowanym
`oneof`: `hello`, `welcome`, `heartbeat`, `presence`, `unlinked`. Pierwsze żądanie musi być `hello`.
`NodeHello` zawiera id/nazwę, adresy, wersję aplikacji, dodatni zakres `min_protocol..max_protocol`
i listę capabilities (`presence`, `unlink`). `LinkWelcome` zwraca własne hello, wybrany wspólny
numer albo 0 oraz `update_node_id`. Obecnie zakres to 1–1; stałe
`COMPUTER_LINK_PROTOCOL` / `MIN_COMPUTER_LINK_PROTOCOL` są niezależne od WorkerLink i UpdateService.

Na drucie `NodeHello.capabilities` (7) zawiera najwyżej 32 wpisy: starsze gatewaye protokołu 1
odrzucają dłuższą listę jako błąd tożsamości. Kolejne funkcje trafiają do addytywnego
`additional_capabilities` (8), ignorowanego przez starszego odbiorcę. Nowy odbiorca scala obie
listy przed zapisem i negocjacją; akceptuje też dawne hello z ponad 32 wpisami w polu 7.
Łączny limit wynosi 128 wpisów, a jego przekroczenie daje `InvalidArgument`, nie błąd
uwierzytelnienia. Wszystkie wysyłane hello (pairing, connect, welcome i zmiana nazwy) używają
tego samego podziału. Nowe domyślne capabilities dopisujemy na końcu listy: pierwsze 32
z nightly.133 zachowują m.in. konfigurację, przenoszenie i aktualizacje aplikacji.
`thread_creation_progress_v1` należy do nowych wpisów na końcu listy. Starszy dom
bez tej funkcji zachowuje zbiorczy krok startu wątku zamiast szczegółowej checklisty.

Brak przecięcia zakresów utrzymuje wyłącznie kanał kontrolny i stan `needs_update` na obu stronach.
Oba gatewaye wyliczają tę samą tożsamość wymagającą aktualizacji; UI pokazuje nazwę partnera albo
„This computer needs an update”. Wersja aplikacji nie decyduje o zgodności. Etap 2 może dodać
nowe warianty `LinkFrame` i capabilities, ale musi wymagać wynegocjowanego dodatniego protokołu
i obsługiwanej funkcji. Istniejące pola/numery/znaczenia pozostają addytywne. Zamrożony
`canopy.update.v1` i WorkerLink nie są zmienione.

Każda strona może inicjować połączenie, więc wystarczy jedna osiągalna strona. Możliwe są dwa
równoczesne strumienie; utrata jednego nie oznacza niedostępności, jeżeli drugi nadal działa.
Heartbeat co 5 s, brak odbioru przez 20 s zamyka strumień; transport dodatkowo używa HTTP/2 PING.
Odbiór heartbeatu aktualizuje czas w pamięci od razu. Zapis `last_seen` działa
w tle, najwyżej raz na 5 s i najwyżej jeden naraz na połączenie. Opóźniony
zapis nie cofa nowszego czasu. Zamykanie usługi czeka na rozpoczęte zapisy.
Reconnect próbuje znanych tras kolejno, z backoff 1–30 s i jitterem; po handshake zachowuje adresy
ogłoszone przez partnera. Nie ma outboxu pracy ani zdalnych akcji w etapie 1.

Unlink zatwierdzony w trakcie handshake odrzuca późny `welcome` i wywołania RPC
od partnera odpowiedzią `unlinked`. Żądanie synchronizacji użycia wysłane zaraz
po handshake nie przerywa kanału kontrolnego przed dostarczeniem odwołania.
Usunięty partner nie odzyskuje tras ani prawa do obsługi RPC.

### Obecność i odwołanie

Obecność zapisuje stan, czas lokalnego zaobserwowania zmiany i last seen. Udany handshake
lub jawne `connected` po wznowieniu przywraca połączenie; niezgodność daje `needs_update`.
Heartbeat nie zmienia przyczyny odejścia. Te same etykiety i czas obowiązują na webie i mobile:
w Linked computers, pickerach, aktualizacjach i paskach read only wątków oraz botów.

| Zdarzenie | Stan protokołu | Etykieta | Czas obowiązywania |
| --- | --- | --- | --- |
| Działające łącze | `connected` | Connected | Do zmiany obecności lub utraty łącza |
| Zapowiedziany restart aktualizacji | `updating` | Updating… | Najwyżej 5 minut bez powrotu |
| Zapowiedziany restart gatewaya przez nadzorcę | `restarting` | Restarting… | Najwyżej 5 minut bez powrotu |
| Zwykłe Quit, Cmd+Q, quit guard lub zamknięcie systemu z czasem na wysłanie | `shutting_down` | Offline since … | Do ponownego połączenia, bez automatycznej eskalacji |
| Otrzymana zapowiedź snu | `sleeping` | Asleep since … | Do wznowienia, bez automatycznej eskalacji |
| Utrata sieci, crash, kill lub brak dostarczonej zapowiedzi | `unreachable` | Unreachable since … | Do ponownego połączenia |

Okno 5 minut liczy odbiorca od zapisania zapowiedzi, według swojego zegara. Tick łącza
(domyślnie co 5 sekund) zmienia niepowracające `updating`/`restarting` na `unreachable`;
„since” oznacza wtedy czas stwierdzenia nieudanego powrotu. Restart gatewaya odbiorcy nie
zeruje okna ani stanów Offline/Asleep: są zapisane w bazie. Reconnect działa automatycznie
również dla tych stanów. Capability `restart_presence` oznacza obsługę `restarting`;
starszy partner dostaje zgodne `updating` z tym samym limitem czasu.

Wszystkie ścieżki instalacji aktualizacji desktopu (automatyczna, przycisk, zdalne żądanie
partnera) dochodzą do wspólnego `before-quit` z `updating`. Zwykłe wyjście dochodzi tam
z `shutting_down`. Kontroler czeka na próbę wysłania przed EOF; gateway zachowuje wcześniejszą
zapowiedź przy graceful shutdown. Nadzorca przed restartem próbuje `restarting`, a potem
SIGTERM; zawieszony proces, który nie obsłuży ani RPC, ani sygnału przed SIGKILL, nie może
zagwarantować zapowiedzi.

Desktop otrzymuje `powerMonitor.suspend` i od razu wysyła `sleeping` prywatnym kanałem
do kontrolera, poza kolejką startu/enrollmentu. RPC ma deadline 500 ms; Electron nie czeka
na wynik i nie opóźnia snu. Jest to best effort: jeśli system wcześniej zatrzyma proces
lub sieć, partner pokaże Unreachable since …, bez zgadywania, że komputer śpi.
`resume` od razu resetuje ochronę nadzorcy; ogłoszenie `connected` czeka 5 sekund.
Kolejny `suspend` anuluje je, więc krótki macOS dark wake/Power Nap zachowuje Asleep.
W tym oknie gateway nie kończy nowych handshake'ów przychodzących; partner nie zobaczy
chwilowego Connected tylko dlatego, że sieć wstała przed użytkownikiem.
`unlock-screen` oznacza powrót użytkownika i ogłasza `connected` od razu. Gateway bez
desktopu i `powerMonitor` sam nie ogłasza snu.

Zapowiedziane odejście kończy otwarte subskrypcje normalnie. Oczekujące komendy otrzymują
`FAILED_PRECONDITION` z zakresem komputera, bez kolejki. Nieoczekiwane zerwanie może
zwrócić `UNAVAILABLE`, również oznaczone `canopy-error-scope: computer`. BFF mapuje taki
wynik na lokalną odmowę HTTP 409, a strumień na ciche SSE `away`; nie loguje awarii gatewaya
i nie zmienia jego globalnego stanu. UI pokazuje obecność i read only przy danym komputerze.

Unlink usuwa aktywny rekord partnera, trasy i certyfikat, a następnie zamyka jego strumienie.
Online peer otrzymuje `Unlinked` i usuwa swój rekord. Gdy był offline, baza zachowuje wyłącznie
id odwołanego węzła (bez adresów i certyfikatu). Przy jego przyszłym połączeniu, po weryfikacji
posiadania tego klucza, serwer odpowiada wyłącznie `Unlinked`; nie przywraca dostępu. Druga strona
uwierzytelnia tę odpowiedź nadal przypiętym certyfikatem. Ponowne jawne parowanie usuwa znacznik
odwołania. To trwałe odwołanie zaufania, nie kolejka komend użytkownika.

### Dowody

`tests/integration/linked-computers.test.ts` uruchamia dwa prawdziwe core/API gatewaya,
dwa listenery mTLS i dwie oddzielne bazy SQLite. Sprawdza piny, szyfrowanie klucza,
replay/wrong/expiry/revoke/limity, obcy poprawny certyfikat, inny klucz pod tym samym adresem,
niezgodność obu stron, obecność, reconnect po restarcie serwisu, nazwy i unlink online/offline.

`tests/integration/linked-pairing-recovery.test.ts` obejmuje ponawianie odmowy autoryzacji
przy zachowanym pinie (trasy ręczne i LAN), gotowość listenera, restart obu gatewayów
z ich bazami i zaszyfrowanymi kluczami, handshake starszych capabilities bez zmiany
protokołu, potwierdzenie innego klucza bez wysłania RPC, powrót przypiętej tożsamości,
usunięcie utrwalonego błędnego ostrzeżenia oraz działającą trasę obok starego adresu.
Wymusza też Unlink między wysłaniem hello a odbiorem welcome i żądania agregatów
użycia przez prawdziwe przypięte TLS: odwołanie dociera, a trasy nie wracają.

## Konkretny protokół etapu 2

Implementacja: `apps/gateway/src/computers/remote.ts` (wywołania na łączu, przepisywanie id),
`apps/gateway/src/api/routed.ts` (trasowanie `GatewayService`), `packages/domain/src/computers.ts`
(format id), UI w `apps/web/src/lib/features/computers`. Bez nowej migracji: capabilities połączenia
są stanem w pamięci, nic z partnera nie trafia do bazy A.

### Capability zamiast nowej wersji protokołu

Gateway ogłasza w `NodeHello.capabilities` funkcję **`remote_threads`**, gdy ma czym obsłużyć wywołania.
Nowe warianty `LinkFrame` (`remote_request` 6, `remote_response` 7, `remote_cancel` 8) są wysyłane
wyłącznie połączeniu z wynegocjowanym dodatnim protokołem **i** tą capability partnera. Gateway etapu 1
zamknąłby strumień na nieznanej ramce, ale nigdy jej nie dostanie, bo jej nie ogłasza. Dlatego
`COMPUTER_LINK_PROTOCOL` zostaje 1: zmiana jest addytywna i negocjowana funkcją, a starszy partner
dalej działa w kanale kontrolnym. Partner połączony bez capability ma w UI stan „Laptop B needs an update
to share its threads” (Settings → Linked computers: znaczek „Needs an update”), a każda akcja na jego
wątkach kończy się tym samym komunikatem (`FAILED_PRECONDITION`).

### Wywołania przez łącze

Przy rozwiązywaniu sufiksu identyfikatora gateway pobiera najwyżej dwa pasujące
identyfikatory komputerów właściciela, z pominięciem roli `origin`. Wymaga
dokładnie jednego dopasowania. Sprawdzenie bezpośredniego powiązania przy
wywołaniu nie wymaga pobierania certyfikatu ani listy adresów partnera.

`RemoteRequest {call_id, method, payload, more}` niesie wywołanie `canopy.ui.v1.GatewayService` (nazwa
metody, binarny protobuf żądania), `RemoteResponse {call_id, payload, more, end, code, message}` kolejne
wiadomości odpowiedzi (unary: jedna, stream: wiele) i koniec z kodem Connect. Ładunki są dzielone na
kawałki 32 KiB (limit ramki łącza 64 KiB zostaje), złożona wiadomość ma limit 48 MiB. `RemoteCancel`
przerywa wywołanie u domu (zamknięty strumień przeglądarki, timeout). Identyfikatory wywołań wybiera
wołający, osobno dla każdego kierunku połączenia. Każda strona może wołać przez dowolne gotowe
połączenie, więc wystarczy, że jedna strona ma listener.

Addytywne `RemoteResponse.thread_failure` (8) zachowuje kategorię i rozmiar
błędu watcha wątku. Przekazywane są tylko kategorie z listy dozwolonej oraz
liczbowy kod/rozmiar; dowolne metadane błędu i lokalna proweniencja zerwanego
łącza nie przechodzą do partnera. Starszy partner ignoruje pole i zachowuje kod RPC.

Dom obsługuje tylko listę dozwolonych metod wątków (`SERVED`): overview, lista i odczyt wątków,
`WatchThread`, tworzenie wątku, wiadomości (kolejka i steer), przerwanie, odpowiedzi na zgody i pytania,
zarządzanie kolejką, ustawienia wątku, tytuł, cel, zadania w tle, przeczytanie/archiwizacja/usuwanie,
modele, katalogi workera, dodawanie projektu (`AddProject`), wzmianki plików, załączniki i bloby osi czasu. Inne metody tego etapu (ustawienia,
instancje dostawców, connectory, boty, harmonogramy, workery, aktualizacje, komputery,
telefony) zwracają `UNIMPLEMENTED`. Żądanie partnera wykonuje się lokalnymi handlerami, jako właściciel
tego gatewaya, bez dalszego trasowania i bez agregacji (brak przechodniości, etap 7). Żądanie
zawierające id innego komputera jest odrzucane. Błędy przechodzą wyłącznie jako kod i komunikat
domeny; nieznany błąd to „internal error” bez szczegółów.

Wywołanie przed wysłaniem sprawdza, czy partner nadal jest sparowany. Unlink zamyka połączenie,
a wraz z nim przerywa wszystkie wywołania w obu kierunkach. Nieoczekiwana utrata połączenia kończy
otwarte wywołania błędem `UNAVAILABLE` („Laptop B disconnected”); zapowiedziane odejście stosuje
ciche reguły z tabeli obecności. **Nic nie jest kolejkowane**: brak gotowego połączenia
to natychmiastowy błąd z powodem z obecności etapu 1 — „Laptop B is unreachable since 19:42”,
„is updating since …”, „is asleep since …”, „is offline since …”, „needs an update”, „must be paired again”
(godzina w strefie użytkownika). Akcje unary mają zwykle limit 30 s; listy lokalne nie czekają na partnerów
i zachowują ich ostatnie znane dane.

### Id i trasowanie w gatewayu

Id z domu dostaje sufiks `~` + pierwsze 16 znaków hex id węzła domu (`<uuid>~<node16>`), np. id wątku,
tury, interakcji, workera, projektu, workspace'u i załącznika. Przepisywanie jest generyczne (refleksja
protobuf): każde pole tekstowe `id`, `*_id`, `*_ids` z wartością uuid. Wątki, workery i projekty
partnera mają `node_id` z pełnym id węzła domu (800 dla projektu i wątku, 802 dla workera;
800–801 workera zajmują pola CLI). Przeglądarka i telefon nie trasują niczego:
wysyłają id tak, jak je dostały. `routed.ts` po sufiksie wybiera partnera (prefiks musi wskazywać
dokładnie jednego), zdejmuje sufiks, wysyła wywołanie i kwalifikuje odpowiedź. Żądanie mieszające id
dwóch komputerów albo lokalny uuid w wywołaniu do partnera jest odrzucane („Choose a project, worker
and thread on the same computer”). Wyjątek: załączniki wgrane na A do wiadomości dla wątku B gateway A
odczytuje i wgrywa na B (`UploadAttachment`), a w żądaniu podmienia na id z B.

Dla `AnswerInteraction` gateway A sprawdza `question_attachments_v1` domu wątku
i przesyła pliki tak samo jak dla wiadomości. W `attachments` zastępuje lokalne
`attachment_id` identyfikatorami domu. Indeks pytania i pozycja w tekście pozostają
bez zmian. Starszy dom nadal przyjmuje odpowiedzi tekstowe.

Steer z plikami używa tej samej trasy: blob najpierw trafia do domu wątku, a jego worker dostarcza
pliki przed sterowaniem trwającą turą. Dom ogłasza capability `steer_attachments_v1`; starszy dom
zachowuje poprzednie działanie (kolejka). A dodaje wtedy `SendMessageResponse.delivery_note`, aby UI
wyjaśniło brak wsparcia zamiast twierdzić, że tura się skończyła. Brak capability workera na domu
również daje kolejkę z zapisanym powodem; pliki pozostają związane z wiadomością.

#### Załączniki w tekście

Plakietki plików w tekście (`MentionKind.ATTACHMENT`, `name` = id załącznika) idą za plikami: gateway A
podmienia ich `name` na id z B razem z `attachment_ids`, a przepisywanie id obejmuje ten rodzaj wzmianki
(jak wątki, boty i konektory). Dom ogłasza capability **`inline_attachments`**. Domowi bez niej A wysyła
wiadomość bez tych wzmianek: znacznik `[nazwa]` zostaje zwykłym tekstem, a pliki idą jak dotąd.
Pośrednik (etap 7) nie przekazuje tej capability, bo starszy pośrednik odrzuca nieznane funkcje
w katalogu; przez pośrednika plakietki też stają się tekstem.

#### Aktualizacje aplikacji partnera

Po wznowieniu aplikacja partnera odzyskuje przeterminowane sprawdzanie lub
pobieranie i raportuje bieżący etap tym samym kanałem sterowania. Zdalne żądanie
aktualizacji dołącza do aktywnej próby zamiast zapisywać Failed z powodem zajętości.
Limity i reguły ponowienia opisuje [updates.md](updates.md).

Capability **`remote_app_update`** dodaje `ComputerUpdateService` (`GetComputerUpdates`,
`RequestComputerUpdate`) do listy `SERVED`, wyłącznie na bezpośrednim łączu; relay ich nie
przenosi. W aplikacji webowej i desktopowej **Settings → App updates → Status** pokazuje wersję i stan
aplikacji partnera oraz jego workery. Oba komputery zapisują zlecenie aktualizacji
w audycie. [Kolejność aktualizacji](updates.md#połączone-komputery)

**Update all** obejmuje aplikacje partnerów i ich binarne workery. Niezależni partnerzy mogą
restartować się równolegle. Po nich restartuje się własna aplikacja. Gateway wznawia
zapisany przebieg po restarcie. Aby zaktualizować CLI dostawcy na workerze partnera,
wybierz tego workera w **Settings → Workers → Agent CLIs**. Wymaga to włączenia
**Share configuration** na obu komputerach.
Zabezpieczone żądanie CLI z `upgrade_only` wymaga `remote_cli_upgrade_only` na używanym
łączu. Bez tej capability gateway prosi o aktualizację Canopy na komputerze partnera.
Pojedyncze żądania bez tego pola nadal działają na starszych połączeniach.

Metody spoza listy z kwalifikowanym id najwyższego poziomu (np. `ListSchedules` dla wątku B) dają
„This isn't available for threads on another computer yet”. Prośbę o sekret można obsłużyć na domu wątku
lub przez bezpośrednie, przypięte łącze z tym domem.
Przypięcia i filtr projektów sidebara mogą zawierać id kwalifikowane (walidacja `isEntityId`).

Komendy `!…` właściciela korzystają z tych samych tras `CreateThread`, `SendMessage`,
zarządzania kolejką i `InterruptThread`. Wykonuje je wyłącznie worker domu wątku,
w jego cwd; komputer przeglądający nie uruchamia lokalnej powłoki. Dom nadal sprawdza
właściciela i lokalizację. Wynik i dokładne wejście agenta wracają przez zwykły
`WatchThread`, bez nowej metody ani przesyłania poświadczeń do workera.

### Zsumowany widok

Odczyty zbiorcze zwracają lokalne dane i ostatni znany stan partnerów bez oczekiwania
na sieć. `GetOverview` dla `thread_mirror` czyta zatwierdzone lokalne lustro.
Zsumowany `ListThreads` używa udanej odpowiedzi `PeerReads`, gdy partner jest osiągalny;
lustro jest fallbackiem podczas pierwszego odczytu, awarii lub offline. Zdrowy polling
nie odczytuje lustra ponownie. Lista kwalifikowanego projektu czyta wprost metadane
lustra. Lista lustra dekoduje wyłącznie `ui.Thread` z
`thread_metadata`, nigdy pełną historię `snapshot`. Migracja 0097 uzupełnia starsze
wiersze i wymaga niepustej kolumny; zapis metadanych i snapshotu jest atomowy.
Reset lustra nie zastępuje poprzedniej generacji przed checkpointem. Listy
odświeża `PeerReads`: jedno wywołanie na klucz komputer/metoda/request, najwyżej cztery
aktywne na komputer, 128 kluczy i 16 MiB odpowiedzi w całym cache. Nieudany odczyt
zachowuje poprzednią odpowiedź. Zwykłe odświeżenie zachowuje stan `fresh`, jeżeli
istnieje udany snapshot; `stale` oznacza dopiero nieudaną próbę. Komunikat oczekiwania
nie pojawia się i nie znika przy każdym pollu. Snapshoty są dekodowane osobno dla każdego odbiorcy.
`linked_read_completed` odświeża zainteresowane widoki bez czekania w pierwotnym RPC. Jest wysyłane
tylko wtedy, gdy odczyt zmienił to, co widzą klienci (nowa odpowiedź, inna treść albo zmiana
powodzenia); odświeżenie z tą samą odpowiedzią nie powoduje odczytów klientów.

Wszystkie czasy I/O partnera są nazwane w `computers/timing.ts`: zwykły odczyt 10 s,
sprawdzenie aktualizacji 120 s, żądanie instalacji 15 min. Limit RPC nie oznacza,
że komputer jest martwy: ten klucz staje się stale i ma 30 s przerwy przed następną
próbą. Zdrowe wyniki można odświeżyć po 5 s. UI pokazuje Loading/Waiting, zachowując
lokalne dane. Utrata łącza otwiera circuit breaker: 30 s, 60 s, 120 s, najwyżej 3 min;
w tym czasie pomijane są wywołania i próby dial. Udany handshake, zweryfikowane
ogłoszenie LAN, wake lub zmiana sieci zerują go od razu. Wyjątkiem od zakazu
automatycznego powtarzania zapisów jest potwierdzanie `SendMessage` z tym samym
`client_request_id` (niżej). Dłuższe limity operacji celowych opisuje ta sama tabela stałych.

### Potwierdzenie wysłanej wiadomości

Timeout nie dowodzi odmowy: dom mógł już przyjąć wiadomość. BFF daje `SendMessage`
10 s (zwykłe RPC mają 3 s), łącze mutacji 30 s, a mobile 20 s na próbę.
BFF zwraca HTTP 202 przy nieznanym wyniku. Po niepotwierdzonej próbie kompozytor
zachowuje żądanie szkicu i sprawdza wynik przez `GetComposerDraftDelivery`.
Ponowienie tego żądania używa tego samego `client_request_id`.
Podczas wysyłki kompozytor blokuje szkic, a przycisk wysyłki pokazuje postęp.
Przy oczekiwaniu na komputer pojawia się „Still waiting for ‹computer›…” w stałym polu
web/desktop lub w nakładce na telefonie.

Dom blokuje wiersz wątku właściciela i atomowo zapisuje efekt oraz potwierdzenie
w `thread_message_receipts` (0099). Współbieżne próby nie mogą zmienić steera w nową
turę, nawet gdy pierwotna tura już się skończyła. Odpowiedź ponowienia odczytuje bieżący
stan zapisanej tury lub steera; komendy platformy, np. `/goal`, też mają potwierdzenie.
Nowe id z drugiego urządzenia oznacza osobną wiadomość: nie deduplikujemy treści.
Nie ma kolejki nowych zapisów offline ani automatycznego ponawiania innych mutacji.

Gatewaye nadawcy i domu logują wynik `SendMessage`, `clientRequestId`, id partnera
i czas, bez treści i adresów. Lista lustra loguje czas, liczbę wątków i bajty metadanych
po przekroczeniu 250 ms. Diagnostyka nie ustala przyczyny historycznego zerwania
połączenia SQL: sterownik ma także limit 16 MiB na pojedynczą ramkę odpowiedzi,
który może zerwać odczyt dużego snapshotu jeszcze przed dekodowaniem protobuf.

`PEER_LONG_CALL_TIMEOUTS`: AddProject 6 min (klonowanie), CreateThread 120 s,
ListWorktrees 120 s (operacje Git), CleanupWorktrees 5 min. Zestawienie TLS ma 5 s,
handshake aplikacyjny 8 s; zwykła celowa mutacja 30 s. To limity jawnej pracy zdalnej,
nie budżety oczekiwania lokalnej strony.

Liveness korzysta z HTTP/2 PING co 15 s i limitu pong 10 s oraz heartbeat aplikacyjnego
co 5 s (cztery pominięte, z tolerancją zatrzymania lokalnego event loop). Wybudzenie
i zmiana interfejsów/adresów niszczą starą sesję HTTP/2; nowe zestawienie ponownie
sprawdza zapisany pin TLS 1.3. Nowe trasy idą starym łączem przed jego zamknięciem
(okno 100 ms), również dla partnera bez listenera. Otwarcie listenera (start gatewaya,
włączenie dostępu sieciowego) nie jest zmianą sieci: nikt nie mógł użyć wcześniejszego adresu,
więc łącza nawiązane przed nim zostają, a partnerzy dostają trasy samą ramką `routes`.
Otwarcie listenera kasuje jednak backoff ponownych prób i obwód odczytów dla partnerów,
żeby gateway od razu połączył się z partnerem bez łącza, zamiast czekać 30 s na koniec backoffu z okresu niedostępności.

`ListBotsResponse.unavailable_computers` wskazuje utracone domy, a
`refreshing_computers` — powolne odświeżenia. Connectors pokazuje notkę przy lokalnych
kontach zamiast błędu strony. App updates zachowuje ostatni snapshot partnera i osobne
`read_state` loading/fresh/stale/unavailable. Polling nie nakłada wywołań; timeout
odczytu nie powoduje kolejnej próby na każdym pollu. Tick Update all też jest single-flight.

| Powierzchnia / RPC | Źródło i zachowanie bez partnera |
| --- | --- |
| Sidebar, overview, listy i pickery workerów/projektów, nowy wątek, filtr projektu, paleta poleceń | Lokalne lustro / ostatni snapshot; wiersze pozostają, offline jest przygaszone. Filtry i czytanie działają; start na niedostępnym workerze jest wyłączony z powodem. |
| Mobile reconnect `mobile_snapshot`, `computer_snapshot` | Ta sama projekcja i wspólne `retainLinkedRows`, `retainProjects`, `workersWithAvailability`; brak pustej listy w trakcie flappingu, również przed wykryciem utraty łącza. Jawny snapshot domu, usuwanie i unlink nadal uzgadniają usunięcia. |
| `GetThread`, `WatchThread`, historia i wyszukiwanie w otwartym wątku | Lokalny mirror seed, odczyt offline; wysyłanie, steer i edycje wymagają domu. |
| `ListModels`, `ListSchedules`, `ListWorktrees`, cele botów/harmonogramów | Ostatnia odpowiedź i odświeżenie w tle; pickery zachowują workery/projekty i wyjaśniają wyłączone akcje. |
| `ListBots`, App updates, Connectors | Cache / lustro bota i stan dostępności; rekordy kont konektorów są lokalne. Zimny lub nieudany odczyt listy botów korzysta z zatwierdzonego lustra także online. |
| Settings: projekty, providers, connectors, proxies, workers, agent environment, Devices | Lokalne rekordy i współdzielona konfiguracja; edycja zdalnego workera ma osobny jawny RPC i owner-scoping. Pobieranie blobów config-sync jest poza transakcją DB. |
| Search i wzmianki | Paleta i sidebar przeszukują zachowany overview. Pod `#` wyszukiwanie wątków (`SearchThreads`) obejmuje lokalny dom. Zgłoszenia i pull requesty (`SearchIssues`) pochodzą z konta GitHub repozytorium oraz konektorów dostępnych w wybranym wątku lub workspace na jego macierzystym gatewayu. Pliki i katalogi należą do wybranego workera. |
| Katalogi agentów i narzędzia `list_agents`, `list_threads`, `list_bots` | Dane z tego samego modułu korzystają z cache i luster. Gdy wątek szuka botów lub bot szuka wątków/projektów, listę udostępnia osiągalny dom po sprawdzeniu bieżących ustawień. W `list_agents` wszystkie domy mają wspólne 200 ms na zwrot nazw botów. Przy przekroczeniu tego czasu narzędzie zwraca dostępne dane z oznaczeniem `loading`, a następne wywołanie ponownie sprawdza dostęp. |

Uzgadnianie w web i mobile usuwa powtórzenia po pełnym id zasobu, niezależnie od
kolejności snapshotu zbiorczego, snapshotu domu i starszych upsertów. Snapshot domu
zastępuje tylko jego wiersze i workspace'y; lokalny rekord wspólnego projektu
pozostaje jednym wierszem. Scalenie widoku `projectChoices` nadal łączy różne id
według globalnego id lub origin oraz wszystkie projekty scratch w jeden wybór.
Usuwa też powtórzone id workspace'ów: po materializacji lokalnego aliasu zachowany
wiersz partnera może wskazywać ten sam workspace co nowy snapshot zbiorczy.

Brak oczekiwania na partnera w lokalnym RPC ogranicza zajęte streamy/fibers. BFF ma
osobne sesje lokalnych i zdalnych unary oraz lokalnych i zdalnych subskrypcji; limit zdalnych wywołań
wychodzących wynosi 64, niezależnie od limitu przychodzących. I/O partnera nie zajmuje
slotów process governor workera. Sam komunikat `active=5` nie dowodzi przyczyny timeoutów.
Log `gateway call failed` zawiera metodę RPC, czas w ms, status i bezpieczny komunikat;
nie zapisuje payloadu, nagłówków uwierzytelniania ani transportowego cause.

- `GetOverview`: lokalne workery i projekty plus ostatnie znane projekcje partnerów,
  oraz `computers` (800): wszyscy partnerzy z obecnością i capabilities.
- `ListThreads` bez projektu i `ListModels` bez workera: lokalne plus partnerzy; z kwalifikowanym
  projektem/workerem — tylko dom. `ListModels` z niekwalifikowanym (lokalnym) workerem czyta tylko
  ten komputer: żaden partner nie ma jego katalogu, więc nie powstaje odczyt partnera.
- `WatchOverview`: lokalny strumień plus, dla każdego udostępniającego partnera, jego `WatchOverview`
  z `include_snapshot`. `computer_snapshot` zajmuje jedną pozycję w kolejce i wlicza się do jej limitu bajtów.
  Dla zgodności ze starszymi klientami gateway wysyła po nim zmiany `worker`/`project`/`thread`, po jednej
  w miarę odbioru strumienia, przed kolejnymi zdarzeniami z kolejki. Zmiana obecności, nazwy
  albo capabilities partnera to `OverviewUpdate.computer` (800), Unlink — `computer_removed` (801).
  Ustawienia, harmonogramy i urządzenia partnera nie są przekazywane. Podsumowania botów partnera
  (`bot`, `bot_removed`) są przekazywane z kwalifikowanymi id; `feeds` partnera decyduje, czy lokalny
  strumień ogłasza `bots` jako wypychane. Migawka telefonu
  (`include_snapshot`) obejmuje także partnerów.
- `linked_read_completed("ListBots")` unieważnia listę botów w web i mobile także przy aktywnym
  feedzie `bots`. Zakończenie odczytu w tle oraz commit lustra powodują ponowny odczyt;
  commit oznacza też cache partnera do odświeżenia. Restart/aktualizacja A zachowuje lustro,
  a nowa subskrypcja klienta odczytuje listę bez czekania na nową wiadomość od bota.
- `ListArchivedThreads` scala lokalne archiwum z widocznymi nagłówkami luster; licznik i stronicowanie obejmują wszystkie domy (szczegóły w sekcji panelu wątku).

W etapie 2 wątki partnera są widoczne **tylko gdy jest połączony** i udostępnia wątki. Gdy zniknie,
UI usuwa jego workery, projekty i wątki z list (lustra offline to etap 3). Otwarty wątek zostaje
na ekranie z ostatnim stanem i krótkim statusem nad composerem, który pozostaje zablokowany.

### UI

Sidebar pokazuje worker wątku bez dodatkowej plakietki komputera. Niedostępny dom
przygasza wiersz; etykieta dostępności zawiera „Read-only” i przyczynę. Nazwa komputera
pozostaje w nagłówku i karcie podglądu wątku. Kompozytor scala projekty według origin (reguły powyżej),
a komputer wybiera się przez worker. Nowy wątek na workerze B używa rekordu projektu z B;
B zostaje właścicielem. Ekrany konfiguracji per komputer (workery, dostawcy, connectory,
domyślne ustawienia wątków, harmonogramy) pokazują wyłącznie własne rzeczy (`ownWorkers`/`ownProjects`),
bo konfiguracja wspólna to etap 4. Wyjątek: lista Projects pokazuje sumę projektów wszystkich
komputerów z komputerami ich workspace'ów, a stronę projektu ma tylko projekt z rekordem na tym komputerze.
Obecnie harmonogramy wątków partnera są dostępne przez dom, a panel zachowuje ich ostatni odczyt offline.

### Dowody

`tests/integration/remote-threads.test.ts`: dwa prawdziwe gatewaye z osobnymi bazami SQLite,
skryptowany worker na B, łącze mTLS. Sprawdza zsumowany overview i modele (bez echa A przez B),
utworzenie wątku z A na workerze B (wątek tylko w bazie B) i strumień na żywo, wiadomość, steer,
kolejkę (usunięcie tury po kwalifikowanym id) i przerwanie wykonane na B, zgodę z B odpowiedzianą z A,
załącznik wgrany na A dostarczony na B, overview na żywo (wątek utworzony na B, obecność „updating”),
niedostępnego partnera (szybka odmowa akcji „unreachable since HH:MM”, zachowany ostatni overview, po
powrocie brak dostarczonej wiadomości), partnera bez capability („needs an update”), odmowę metod
spoza listy i żądań przez inny komputer oraz brak dostępu po Unlink w obie strony, także surowym
przypiętym strumieniem z `remote_request` (odpowiedź wyłącznie `unlinked`).

Odroczone po etapie 2 (lustra i kursory są już opisane w etapie 3): wspólna konfiguracja, harmonogramy i sekrety (4), boty
i szyna agentów przez granicę (5), archiwum partnera w sidebarze A, wyszukiwanie wątków partnera we
wzmiankach.

## Konkretny protokół etapu 3

Implementacja: `apps/gateway/src/computers/mirror.ts`, runtime łącza i `api/routed.ts`;
migracja **0049_thread_mirrors**. To wyłącznie projekcje do odczytu: żadne API wykonawcze,
planista, bot ani outbox nie korzysta z tabel lustra.

### Dziennik domu i subskrypcja

Capability **`thread_mirror`** rozszerza istniejący protokół 1–1. Nie podbijamy numeru:
wszystkie zmiany proto są addytywne, a nową subskrypcję uruchamiamy tylko przy wspólnym
protokole i capability obu stron. `ThreadMirrorService.WatchThreadMirror(MirrorRequest{cursor})`
działa jako wewnętrzna metoda transportu `RemoteRequest`/`RemoteResponse` po przypiętym mTLS;
nie jest zarejestrowana jako publiczne RPC gatewaya ani listenera parowania. Nadal obowiązują
limity i anulowanie wywołań etapu 2 oraz sprawdzanie aktywnego partnera przed obsługą.
Nie ma routingu do trzeciego komputera.

`computer_thread_clock(owner_user_id,epoch,revision)` nadaje kursor **`<uuid-epoki>:<rewizja>`**.
Trigger aktualizuje licznik wiersza i dopisuje `computer_thread_changes` w transakcji zmiany
wątku, itemu, tury/kolejki, interakcji, celu, steeru, zdarzenia diagnostycznego, dostarczenia busa
lub stanu przeczytania. Zmiana projektu,
workera lub workspace'u unieważnia metadane overview. Licznik wiersza, zamiast sekwencji SQL,
zapewnia kolejność commitów: nie da się zatwierdzić rewizji N+1 przed N i pominąć spóźnionego N.
Triggery są `DEFERRABLE INITIALLY DEFERRED`: dopisują dziennik na końcu transakcji, po blokadach
danych wykonawczych. Wspólny transakcyjny advisory lock porządkuje także zmiany metadanych
wielu właścicieli. Dzięki temu licznik nie odwraca kolejności blokad tury i wątku.
Dziennik zawiera identyfikatory, nigdy wiersze sekretów ani payloady komend.

Od migracji `0153_thread_notice_replication` trigger transkryptu jest kolejkowany
wyłącznie przy insercie `kind='notice'`, aktualizacji z poprzednim lub nowym
`kind='notice'` oraz usunięciu notice. Warunek jest sprawdzany przed odroczeniem,
więc delty tekstu i pozostałe zdarzenia nie zajmują blokady dziennika ani nie
tworzą nieistniejących encji notice. Itemy i tury unieważniają własne projekcje;
ingest przesuwa nagłówek przez `threads.last_seq`. Ta sama reguła obowiązuje
przy unieważnianiu potomków forka. Usunięcie prawdziwego notice zachowuje
tombstone pod jego seq, a czyszczenie treści wątku z `purged_at` nadal pomija
te unieważnienia. Istniejące opublikowane rekordy, epoki i kursory pozostają
bez zmian, żeby zachować ciągłość replay.

Subskrypcja odczytuje zmiany co 250 ms i scala wielokrotne unieważnienia tego samego wątku.
Zmiana źródła forka unieważnia też jego potomków, którzy pokazują odziedziczone itemy i tury.
Publikuje pełny `ThreadSnapshot` przy pierwszej synchronizacji, a przy wspólnej capability
`thread_mirror_delta` — przyrost względem zapisanego kursora. Starsi partnerzy nadal dostają
pełne projekcje przy każdej zmianie. Metadane workerów/projektów pozostają minimalne.
Zwykły żywy snapshot UI zachowuje do 200 komunikatów diagnostycznych; publisher lustra
uzupełnia je pełną historią z dziennika domu. Nie przycinamy itemów, tur ani komunikatów.
Sekrety wątku i harmonogramy są usuwane z projekcji; konfiguracja
providerów, poświadczenia i wartości sekretów platformy nie są przesyłane ani zapisywane.
Treści zwykłych wiadomości/transkryptu pozostają treścią rozmowy użytkownika.

Oś czasu jest przesyłana jako `snapshot_start`, nagłówek, fragmenty kolekcji i `snapshot_end`.
Limit 48 MiB dotyczy pojedynczej wiadomości transportu (np. pojedynczego itemu), nie całej osi.
Receiver składa pełny snapshot przed zapisaniem; urwany fragment nigdy nie zastępuje historii
częściową listą itemów. Domyślnie przechowujemy **pełne osie czasu**, także wątków archiwalnych;
limit retencji osi to późniejsza opcja. Dziennik unieważnień zachowuje około 10 000 ostatnich
zmian właściciela; nie ogranicza to długości zapisanej historii.

### Kursor, luki i atomowa resynchronizacja

Partner zapisuje `computer_mirror_state(owner_user_id,origin_node_id,cursor,generation,overview)`
i `computer_mirror_threads(owner_user_id,origin_node_id,generation,thread_id,snapshot)`.
Snapshoty są projekcjami protobuf; nie wstawiamy niczego do lokalnych `threads`, `turns`,
`worker_commands` ani tabel uprawnień. Klucze obce do partnera mają `ON DELETE CASCADE`.

Po reconnect/restart subskrypcja wysyła ostatni zapisany kursor. Dom sprawdza epokę, zakres
i ciągłość dostępnych rewizji. Brak kursora, za stary kursor, kursor z przyszłości/innej epoki
lub luka w dzienniku powodują pełny resync wszystkich wątków tego partnera. Skala osobista
uzasadnia resync całego partnera zamiast osobnego protokołu naprawy zakresów. `previous_cursor`
przy przyroście chroni przed pominięciem/niezgodnością partii; błąd uruchamia resync od zera.

Pełny resync przygotowuje osobną generację. Stara pozostaje widoczna aż do końcowego `commit`;
przełączenie generacji, metadanych i kursora jest jedną transakcją. Zamknięcie subskrypcji usuwa
niedokończoną generację, zachowując poprzedni czytelny stan. Po SIGKILL osierocone generacje
pozostają niewidoczne i są usuwane przy kolejnym zatwierdzonym checkpointcie. Przyrosty aktualizują
projekcje po kluczu wątku; końcowy checkpoint zapisuje kursor, więc ponowienie po awarii jest idempotentne.
Cursor jest pobierany **przed** projekcjami: zmiany współbieżne zostaną ponownie objęte kolejną
partią. Usunięcie daje tombstone (`removed_thread_id`); pełny resync usuwa brakujące wątki.
Archiwizacja i przywrócenie zmieniają wiersz/status, kolejność itemów pozostaje z domu.
Każdy fragment sprawdza poprzedni kursor, a checkpoint także format, epokę i postęp rewizji.
Blokada wiersza i porównanie kursora oraz generacji odrzucają opóźnioną subskrypcję innej
instancji gatewaya, także gdy resync zachował ten sam kursor.
`subscription_id` nadawane przy starcie receivera odcina starszą subskrypcję również przed
pierwszym checkpointem, gdy obie wystartowały z tej samej generacji i kursora.

### Przyrostowe otwarcie i publikacja

Migracja **0088_thread_mirror_delta** rozszerza istniejący dziennik o `entity_kind` i `entity_id`.
Nie tworzy drugiego kursora ani dziennika. Dom odczytuje w jednej transakcji repeatable-read
zegar, ciągły zakres dziennika, wątek oraz wybrane itemy, tury i komunikaty. Każdy odczyt
pozostaje ograniczony do właściciela. Klucze itemów i tur wybierają aktualne projekcje, a brak
wiersza daje tombstone; komunikaty są scalane po seq. Pozostałe pola snapshotu (m.in. kolejka
w turach, interakcje, steery, dostarczenia i cel) przenoszą bieżący stan.

Przy wspólnej capability `thread_mirror_delta` partner przekazuje zapisany kursor w wewnętrznym
`WatchThreadRequest.mirror_cursor` (800). Pierwszą odpowiedzią jest `ThreadUpdate.delta` (801):
`base_cursor`, częściowy snapshot, usunięte identyfikatory itemów/tur i seq komunikatów.
Gateway partnera scala go z kopią odczytaną razem z tym kursorem i przekazuje klientowi zwykły
pełny snapshot; później płyną dotychczasowe żywe zdarzenia. Historia nie przechodzi ponownie
przez łącze komputerów, ale lokalna odpowiedź BFF nadal zawiera pełną oś czasu.

Publisher lustra używa tego samego wyboru zmian z `MirrorRequest.incremental` (2).
`delta_start`, fragmenty kolekcji i `delta_end` zastępują pełne snapshoty aktywnych wątków.
Receiver składa całą deltę, sprawdza bazowy kursor i aktualną generację pod blokadą wiersza,
a następnie zapisuje pełną lokalną projekcję. Przerwana delta nie zmienia historii. Brak bazy
lub niezgodny poprzednik wymusza pełną resynchronizację. Sekrety i harmonogramy są usuwane
również z przyrostów przed zapisem.

Pełny snapshot wraca przy luce, innej epoce, przyszłym kursorze, wpisach dziennika sprzed
migracji lub zmianie źródła/granicy forka. Zmiana odziedziczonej historii także wymaga pełnej
projekcji potomka. Wątki z historią przeniesioną z innego komputera konserwatywnie korzystają
z pełnych snapshotów. Relaye nie reklamują jeszcze nowej capability i zachowują pełny protokół.
Tak samo traktowane są wątki z turami opartymi na zmiennych rekordach źródłowych (agent bus,
interakcja, harmonogram, bot lub zadanie w tle): sam klucz tury nie opisuje zmian pól z joinów.
Zmiana outboxa z `turn_id` zapisuje natomiast klucz tej tury w dzienniku, aby stan `dispatched`
pozostawał aktualny także przed pierwszym zdarzeniem workera.
Numer protokołu łącza pozostaje bez zmian: nowe pola są addytywne, oba końce muszą reklamować
capability, a starszy dom lub partner nadal używa dotychczasowych snapshotów.

### Żywotność subskrypcji i odzyskiwanie

Status (2026-12-01). Gateway na SQLite odtwarza pominięte aktualizacje
`WatchThread` z dziennika właściciela, także po edycji historii odziedziczonej
przez fork. Strony sekwencyjne porządkują elementy po 64-bitowej pozycji
i identyfikatorze. Jeśli element wskazany jako początek poprzedniej strony
zniknął, gateway zwraca najnowszą stronę.

Lokalny `WatchThread` UI również co 5 s porównuje trwałą rewizję z
checkpointem snapshotu. Nowsza rewizja, luka `event.seq` lub opóźnienie lokalnego
event loop wymusza ponowną subskrypcję z zachowaniem załadowanego okna historii.
Klient dostaje `syncing=true`, następnie deltę lub pełny snapshot. Stall i ponowienie
pozostawiają log bez treści. Brak fan-outu podczas końca tury nie wymaga ponownego
otwierania strony: kolejny probe odzyskuje trwały stan.

Probe lokalny i heartbeat domu uwzględniają zmiany danego wątku, odziedziczonych
źródeł oraz metadanych współdzielonych. Aktywność niezależnego wątku nie wymusza
resnapshotu. Nowa epoka lub usunięty fragment dziennika wymusza ponowną walidację;
tury z mutowalnymi źródłami nadal używają konserwatywnego zegara właściciela.

Połączenie transportowe i aktualność widoku są sprawdzane oddzielnie. HTTP/2 PING
(15 s, budżet pong 10 s), heartbeat całego łącza i heartbeat SSE z BFF nie dowodzą,
że `WatchThread` lub `WatchThreadMirror` nadal dostarcza zmiany. BFF przekazuje
zdalny `WatchThread` przez oddzielną pulę subskrypcji do lokalnego gatewaya;
gateway kwalifikuje id i otwiera niezależne wywołanie na domu. Nie ma współdzielonego
licznika konsumentów otwartego wątku. Cache historii UI zachowuje checkpoint,
ale ponowne otwarcie zawsze sprawdza go w domu. Listy korzystają niezależnie
z trwałego lustra. Zerwanie transportu nadal kończy wszystkie jego wywołania;
ponowne zestawienie i circuit breaker zachowują reguły opisane wyżej.

Nowa capability **`thread_watch_liveness`** negocjuje wyłącznie addytywne pola:
`WatchThreadRequest.watch_liveness` (808), `ThreadUpdate.watch_cursor` (808),
`MirrorRequest.heartbeat` (3) i `MirrorUpdate.heartbeat` (13). Numer protokołu
komputerów, `WORKER_LINK_PROTOCOL` i zamrożony UpdateService pozostają bez zmian.
Starszy partner nie musi znać tych pól.

1. Dom aktywnego wątku co 5 s odczytuje trwały zegar właściciela i wysyła
   `watch_cursor`, niezależnie od fan-outu Hub. Partner porównuje go z ostatnim
   atomowym checkpointem snapshotu. Nowa rewizja powoduje ponowny odczyt:
   klient przyrostowy dostaje deltę względem tego checkpointu, pozostali pełny
   snapshot. Zdarzenia na żywo nie przesuwają checkpointu. Zegar obejmuje
   właściciela. Bez dodatkowej capability także zmiana innego wątku może spowodować rewalidację.
2. Brak pierwszego snapshotu lub kolejnego heartbeat przez 15 s przerywa
   konkretne wywołanie. Po utracie działającej subskrypcji gateway oznacza widok
   istniejącym `syncing=true` i raz próbuje pełnego snapshotu, z pustym kursorem.
   Nieudana naprawa kończy się błędem o zakresie `computer`, obsługiwanym przez
   istniejący stan reconnect/unreachable klienta. Ponawiane są tylko odczyty.
3. Zdarzenia `event.seq` muszą następować bez luk po `snapshot.last_seq`.
   Duplikaty są pomijane; luka albo delta z inną bazą wymusza pełny snapshot.
   Okno stron i granica najstarszej załadowanej tury zostają zachowane.
4. Publisher lustra wysyła co 5 s ramkę z ostatnim zatwierdzonym kursorem,
   dopiero po zakończeniu całej partii. Receiver sprawdza zgodność z własnym
   checkpointem; brakujące fragmenty lub commit nie są uznawane za aktualny stan.
   Timeout 15 s albo luka zeruje kursor i wymusza nową generację. Poprzednia
   pozostaje czytelna do commitu. Nieudana synchronizacja oznacza partnera jako
   `unreachable` w projekcji UI, nawet przy zdrowym transporcie; poprawny commit
   albo heartbeat potwierdzający ten sam checkpoint usuwa ten stan. Zwykłe
   zerwanie łącza zachowuje checkpoint do wznowienia.
5. Bez wspólnej capability działający watch jest ponownie sprawdzany najpóźniej
   co 30 s. `WatchThread` ponawia odczyt od checkpointu, jeśli stary dom go obsługuje;
   w przeciwnym razie dostaje pełny snapshot. Lustro odnawia pełną generację.
   To planowa rewalidacja, bez oznaczania zdrowego partnera jako niedostępnego.

Przy standardowym interwale łącza ponowny start lustra następuje na kolejnym ticku
(do 5 s po wykryciu problemu). Czasy zakładają działający lokalny event loop;
po jego zatrzymaniu kontrola następuje po wznowieniu. Opóźniony event loop domu
nie usuwa trwałego dziennika: revision probe i ponowny snapshot uzupełniają
zmiany nawet wtedy, gdy żywy fan-out ich nie przekazał.

Lokalne i zdalne watchy korzystają ze wspólnego mechanizmu `threadWatchRevision`.
Jeden koordynator na runtime i właściciela grupuje odczyty o tym samym interwale
w jeden odczyt dziennika co 5 s. Nie zmienia formatu kursora ani protokołu heartbeat.
Dla każdego
watcha `watch_cursor` wskazuje największą rewizję dotyczącą jego wątku, źródeł odziedziczonej
historii lub wspólnych metadanych. Gdy nie ma takiej zmiany, potwierdza checkpoint
początkowego snapshotu. Aktywność niezależnego wątku nie otwiera ponownie cichego watcha.
Zdarzenia live nadal nie przesuwają atomowego checkpointu.
Pozycja sprawdzonego dziennika jest osobna od rewizji danych watcha: po każdym odczycie
przesuwa się do głowy właściciela, także po niezależnej zmianie. Kolejny heartbeat skanuje
tylko nowsze wpisy. Usunięcie już sprawdzonych wpisów nie unieważnia cichego watcha;
luka w jeszcze niesprawdzonym zakresie nadal wymaga rewalidacji.

Luka w zachowanym dzienniku, inna epoka oraz dane zależne od zewnętrznych źródeł tur
(wywołania agentów/botów, interakcje, harmonogramy i tury z zadań w tle) wymagają
konserwatywnej rewizji właściciela. Tak samo działa wątek z wychodzącymi wywołaniami
szyny agentów. Utrata wpisów nie jest traktowana jako brak zmian. Wspólny odczyt jest
owner-scoped i obejmuje wyłącznie już autoryzowane subskrypcje; zamknięcie ostatniej
usuwa timer. Różne interwały mają oddzielne terminy bez zwiększania częstotliwości
wolniejszego watcha. Zasady wznowienia delty i pełnego snapshotu pozostają bez zmian.
Gdy trwała głowa dziennika nie zmieniła się, zapytanie pomija rekursję źródeł historii
i odczyty zależności tur/szyny. Nadal czyta zegar i autoryzowany rekord wątku: sam cache
publikacji w pamięci nie wykryłby utraty fan-out ani zmiany epoki.

Capability **`thread_watch_coalesce`** dodaje `WatchThreadRequest.watch_coalesce` (810)
i `ThreadEventUpdate.first_seq` (810). Dom włącza ją tylko dla obustronnie negocjowanego
watcha z liveness. Scala kolejne `item_delta` tego samego itemu, pola, wątku i tury
przez najwyżej 40 ms i do 16 384 znaków UTF-16. Nowa linia, inny rodzaj zmiany lub heartbeat
kończy partię. Pojedynczy większy fragment wychodzi od razu. `seq` jest końcem partii,
`first_seq` jej początkiem; partner wymaga ciągłości od ostatniego zastosowanego numeru
i akceptuje zakres tylko dla `item_delta`. Luka albo częściowe nakładanie zakresów
wymusza odczyt pełnego stanu. Duplikaty całej partii są pomijane. Po scaleniu `raw_json`
jest puste; tekst, kolejność i wynik reduktora pozostają takie same. Bez capability dom
wysyła pojedyncze zdarzenia. Klienci UI mogą ignorować addytywne `first_seq`.

Snapshoty i delty lustra grupują powtarzane pola w fragmenty do około 32 KiB protobuf;
pojedynczy większy element wychodzi osobno, w istniejącym limicie pojedynczej wiadomości RPC.
Pola zachowują kolejność, a ramki start/end i atomowy commit pozostają bez zmian.
Starszy odbiorca obsługuje grupy przez istniejące repeated fields, bez nowej capability.
Publisher żądań i odpowiedzi RPC czeka na wolne miejsce w kolejce transportu.
Samo oddawanie pętli I/O co 16 fragmentów nie wystarcza: wolne łącze nadal mogło
przepełnić kolejkę i zerwać wszystkie subskrypcje przez lokalny HTTP/2 GOAWAY.
Anulowanie RPC i zamknięcie łącza odblokowują oczekujących producentów. Pozostałe
sloty pozostają dostępne dla heartbeatów, anulowań i ramek sterujących.

Zapisany snapshot lustra i jego kursor są odczytywane jednym zapytaniem, więc pochodzą
z tej samej generacji. Tak samo odczytywana jest baza delty.

### Synchronizacja zakresami sekwencji — kontrakt migracji

Kolejność blokad publikacji: wiersz źródłowego `threads` przez `KEY SHARE`,
bariera `canopy.thread_ranges:<id>` i zegar `thread_replication_clock`.
Przenoszenie, `SendMessage` i ingest blokują
wiersz wątku przed odroczonym zapisem dziennika. Odroczone triggery biorą globalną
blokadę `canopy.thread_mirror_journal` przed barierami wątków i zegarami;
nie mogą pod tymi blokadami ponownie blokować wierszy `threads`.

Kontrakt powstał dla blokad wierszy w PostgreSQL. SQLite serializuje transakcje zapisu
przez `BEGIN IMMEDIATE`, a układ tabel pozostał bez zmian. Zegar wskazuje na niezmienny wiersz `thread_replication_sources`, a dopiero
ten na `threads`. Bootstrap tworzy go po zablokowaniu źródła. Dziennik aktualizuje
wyłącznie zegar; usunięcie wątku nadal kaskadowo usuwa źródło, zegar i zakresy.
Publikacja nie bierze globalnej blokady dziennika. Błąd publikacji jest utrwalany
w osobnej transakcji po zwolnieniu blokad odczytu.

Ta sekcja opisuje docelowy protokół kolejnego stosu zmian. Opisane wyżej
`MirrorRequest`/`MirrorUpdate` pozostają ścieżką zgodności. Nowa ścieżka wymaga
capability obu komputerów i nigdy nie wysyła ani nie składa pełnego snapshotu wątku.
Nie może automatycznie wrócić do snapshotu po błędzie zakresu.

**Tożsamość i kolejność.** Kursor zawiera dom, id wątku, trwałą losową epokę
i ostatnią zapisaną `replication_seq`. To osobna, ciągła sekwencja dziennika
replikacji wątku, obejmująca również metadane, kolejkę tur, interakcje, usunięcia
i zmiany historii. Istniejące `thread_events.seq` pozostaje kolejnością transkryptu;
samo nie opisuje np. zmiany tytułu albo zakolejkowania tury. Rekord replikacji
zachowuje oryginalny seq transkryptu, gdy go ma. Sekwencje różnych wątków nie są
porównywalne. Numer jest przydzielany w transakcji zmiany, w kolejności commitów,
więc nie istnieje późniejszy commit o numerze niższym od potwierdzonego.

Dziennik przechowuje wyłącznie publiczne projekcje lub ich przyrosty: nagłówek,
turę, item, notice, interakcję, cel, steer i dostarczenie szyny. Nie kopiuje tabel
wykonawczych, lease'ów, sekretów ani poświadczeń. Początkowy stan istniejących
wątków jest zamieniany na ponumerowane rekordy pojedynczych encji podczas migracji;
nie powstaje zbiorczy snapshot. Nowe mutacje i rekordy dziennika są atomowe.
Dziennik zakresów domu zachowuje ostatnie 10 000 rekordów bieżącej epoki oraz
godzinny okres ochronny dla świeżych wpisów. Sprzątanie usuwa ciągły, stary
prefiks po najwyżej 256 wierszy, z uwzględnieniem nieopublikowanych wpisów
i ochrony obowiązujących dzierżaw. Źródłowe encje pozostają w bazie, a
odbudowa odczytuje ich aktualną projekcję. Aktywna subskrypcja ma dzierżawę od swojego seq, więc wolny klient nie
traci następnego rekordu. Po wygaśnięciu starego kursora dom zaczyna nową epokę
i uruchamia istniejący bootstrap samych identyfikatorów encji, zamiast zwracać `DataLoss`
za prawidłową utratę replayu. Odbiorca stosuje tę epokę jak pełną odbudowę i
zachowuje poprzednią widoczną generację do zatwierdzenia nowej. Nadal obowiązują
partie do 64 rekordów / 64 KiB; nie powstaje pełny protobuf historii w pamięci.
Aktywny bootstrap lub wpisy młodsze niż godzina mogą czasowo przekroczyć 10 000.
Klient UI z wygasłym kursorem otrzymuje zwykłe ograniczone okno z pagingiem,
bez odbudowy całego lustra.

Odbiorca utrwala encje osobno, z indeksami dla okien historii; nie przepisuje
całego protobufu wątku po każdej partii. Dzierżawy generacji snapshotów oraz
content-addressed treści są owner-scoped i wygasają po godzinie. Bieżąca treść
każdej encji ma jeden dodatkowy wskaźnik, więc odebrany offline snapshot nadal
może pobrać aktualny duży wynik po wygaśnięciu lease'u partii; poprzednie wersje
treści są sprzątane po wygaśnięciu wszystkich lease'ów.

Okno historii dobiera rekord steera po `client_id` widocznego itemu wiadomości,
również gdy nadawca nie mieści się w ostatnich metadanych. Dom i lustro offline
dołączają tę zależność razem z itemem w jego budżecie bajtów. Dzięki temu starsze
wiadomości agentów zachowują podpis nadawcy i właściwą treść przy przewijaniu;
scalanie stron i cache klienta nie odrzucają tych rekordów.

Wskaźnik bieżącej encji jest unieważniany atomowo przy zmianie źródła, a nowa
projekcja zapisuje nowy hash. Odtwarzanie starej zapieczętowanej partii nie
przywraca poprzedniego wskaźnika. Ponowne wydanie okna z cache odnawia lease;
brak któregokolwiek hasha powoduje świeżą projekcję zamiast wydania martwego
odnośnika. Odczyt porcjowany treści również odnawia godzinę ochrony.
Stare epoki i wygasłe lease'y są usuwane w ograniczonych partiach. Usunięcie
wątku po retencji usuwa też generacje, lease'y i wskaźniki bieżących encji.
Testy: `tests/integration/thread-replication-retention.test.ts` (retencja sufiksu,
pending rows, owner scoping, snapshoty z cache, restart i błędy prawdziwej luki).

**Partia i postęp.** Subskrybent przekazuje swoją epokę i trwały seq. Dom wysyła
wyłącznie rekordy o większym seq, maksymalnie 64 rekordy i 64 KiB zakodowanej
wiadomości na partię, łącznie z kopertą. Duże pola itemów, zwłaszcza wyniki narzędzi,
mają krótki podgląd oraz content-addressed odnośnik do treści pobieranej leniwie.
Limit dotyczy rzeczywistego protobufu, nie długości tekstu ani oszacowania JSON.
Niepodzielny duży rekord otrzymuje odnośnik do treści; nie zwiększa limitu partii.

Partia podaje `base_seq`, ostatni zawarty seq i `head_seq` domu z tego samego
spójnego odczytu. `remaining = head_seq - applied_seq` liczy rekordy replikacji,
a nie widoczne wiadomości rozmowy ani bajty blobów pobieranych leniwie.
Wartość zero oznacza kompletność względem podanego head; następna zmiana może go
zwiększyć. Diagnostyka rozdziela trwały seq, head, pozostałe rekordy, bajty partii
i stan live. Brak head oznacza nieznany postęp, nigdy pozorne zero.

`thread_range_state.last_synced_at` (migracja 0126) zapisuje czas zastosowania
partii w tej samej transakcji co kursor i encje. Ponowne odczytanie diagnostyki,
błąd i duplikat partii nie przesuwają tego czasu. Historyczne kursory mają `NULL`
do następnej zastosowanej partii; UI nie zastępuje go czasem odświeżenia strony.

**Trwałość i flow control.** Odbiorca sprawdza epokę i ciągłość, stosuje rekordy
i przesuwa kursor w jednej transakcji, dopiero potem potwierdza seq domu. Dom ma
najwyżej jedną niepotwierdzoną partię danej subskrypcji i czeka również na pojemność
transportu. HTTP/2 ani kolejka linku nie zastępują potwierdzenia zapisu w bazie.
Utracone potwierdzenie jest bezpieczne: retransmisja jest idempotentna, a reconnect
przekazuje kursor odczytany z bazy. Anulowanie, utrata linku i timeout zwalniają
oczekiwanie producenta oraz subskrypcję. Inne wątki i unary nadal działają.

Po osiągnięciu head producent wysyła osobny heartbeat co 5 s, bez pustej partii,
transakcji odbiorcy i ACK. Niezmieniony zegar właściciela nie wymaga ponownego
odczytania listy head wszystkich wątków. Nowy seq, epoka lub zmiana metadanych
ponownie uruchamia odczyt; początkowy bootstrap nadal wymaga trwałego ACK.

`WatchThreadMirror`, `AckThreadRange` i `GetThreadRange` pozostają przypisane
do pierwotnego domu dziennika także po przeniesieniu wątku. Kursor, epoka
i identyfikator subskrypcji nie są żądaniem akcji na obecnym domu wątku.
Stary dom przyjmuje ACK partii zapisanej przed cutoverem, a wznowiona
subskrypcja usuwa poprzednie lustro. Naprawa zakresu usuniętego źródła zwraca
`NotFound`; nie kieruje starej epoki do nowego domu. Zwykłe odczyty i zapisy
wątku nadal podążają za przekierowaniem.

**Luki, epoki i live.** Gdy `base_seq` nie odpowiada trwałemu kursorowi albo brakuje
kolejnego seq, odbiorca żąda dokładnie brakującego zakresu od ostatniego ciągłego
zapisu. Nie przesuwa kursora przez lukę. Duplikaty już zapisanych rekordów są
pomijane. Live tail używa tych samych partii, sekwencji i potwierdzeń co catch-up.
Heartbeat potwierdza transport i head, ale sam nie potwierdza zapisu rekordów.

Nieznana epoka, np. po odbudowie bazy domu, rozpoczyna osobny zakres od seq 0.
Stary stan pozostaje dostępny jako cache i nie miesza się z rekordami nowej epoki.
Pobieranie nowej epoki nadal jest ograniczone liczbą i bajtami, z trwałym postępem
każdej partii. Brak zakresu po stronie domu jest jawnym błędem integralności,
a nie poleceniem pełnego resync. Nieznane addytywne pola są tolerowane; nieznany
typ rekordu jest zachowywany do późniejszego odczytu, z placeholderem w UI.
Uszkodzony rekord zatrzymuje tylko ten wątek i zapisuje beztreściową diagnostykę.

Pamięć procesu nie przechowuje dziennika ani blobów. Bieżąca partia oraz jej
przejściowe kodowanie są lokalne dla odczytu; producent zwalnia referencję po ACK
albo zamknięciu subskrypcji. Oczekiwanie na ACK przechowuje tylko kursor i callback.
Dom pamięta skalarne heady i kursory aktywnej subskrypcji (koszt zależny od liczby
wątków, bez treści historii), usuwane przy jej zamknięciu. Błędy publikacji zapisuje
`0121_thread_publication_failures`: najwyżej 512 bajtów oczyszczonego protobufu na
wiersz w bazie, z sygnaturą epoki/head/wersji i terminem backoffu. Nie ma globalnej
mapy błędów w heapie. Deterministyczna awaria pozostaje wstrzymana także po reconnect;
zmiana sygnatury źródła pozwala spróbować ponownie. Poprawny odczyt usuwa błąd,
a usunięcie wątku usuwa go kaskadowo.

Opcjonalny test `CANOPY_SYNC_MEMORY=1 bun test tests/integration/thread-sync-memory.test.ts`
sprawdza osobne heap-y dwóch procesów po GC: 1/10/50 wątków, zwiększenie historii,
5 cykli rozgrzewki, potem 20 reconnectów i 20 rzeczywistych błędów dekodowania.
Tolerancje są stałe: 4 MiB względem rozgrzewki i pomiędzy rozmiarami fixture,
1 MiB dryfu mediany ostatnich pięciu cykli względem pierwszych pięciu. Zbiera
wyłącznie liczniki i pamięć, bez payloadów i snapshotów heapu. To kontrola retencji,
nie benchmark opóźnień ani dowód stałego RSS natywnego alokatora.

**Przejście między wersjami.** Nowe RPC, capability i pola mają nowe numery proto.
Stare numery, wiadomości i zamrożony kontrakt aktualizacji pozostają bez zmian.
Nowy komputer obsługuje stary format dla partnera bez capability. Para z nowym
capability używa wyłącznie zakresów; błąd nie powoduje downgrade do snapshotów.
Usunięcie ścieżki zgodności wymaga osobnej decyzji o wsparciu starszych wersji.

Weryfikacja protokołu obejmuje dwa prawdziwe gatewaye: duży wątek, przerwanie
przed i po zapisie partii, utratę ACK, naprawę luki, zmianę epoki, live tail,
poprawny remaining oraz zgodność ze starszym partnerem. Testy mierzą zakodowane
bajty, liczbę rekordów, największą liczbę niepotwierdzonych partii i pamięć procesu
podczas catch-up. Wyniki pomiarów pozostają poza repozytorium.

### Ograniczenia buforów synchronizacji

Dogrzewanie cache klienta używa tego samego seq i ograniczonych zakresów co widoczny
watch, także dla kwalifikowanych id wątków partnera. Overview odczytuje head lustra
z `thread_range_state.visible_epoch/visible_applied_seq` po autoryzowanym powiązaniu
owner + peer. Nie pyta domu przez sieć i nie zakłada, że lustro jest równe headowi
offline domu. Po nadrobieniu lustra następny head uruchamia kolejną deltę klienta.
Zdalny odczyt w tle wymaga `THREAD_RANGES`; brak capability nie może przełączyć go
na starszą ścieżkę pełnej historii. Odczyt preferuje lokalny, trwały mirror także
przy niedostępnym domu. Migracja 0134 zachowuje sufiks niezmiennych rekordów
(w tym tombstone): maksymalnie 256 rekordów / 256 KiB na epokę i wątek.
Podczas odbudowy pozostaje dodatkowo poprzednia widoczna epoka. Odczyt zwraca
maksymalnie cztery partie po 64 rekordy / 64 KiB, z headem widocznego checkpointu.
Brak sufiksu po aktualizacji, retencji lub zmianie epoki oznacza nowe ograniczone
okno ze stronicowaniem. Lustro respektuje mniejsze `page_size`, najwyżej
24 tury i 128 wpisów. Telefon prosi w tle o 8 tur i 48 wpisów.
Odczyt nie uruchamia odtwarzania pełnej historii ani
nowej subskrypcji domu. Unlink usuwa także sufiks przez kaskadę FK.
Unlink usuwa wątek z zestawu overview; cache
nie nadaje uprawnień i każde kolejne żądanie przechodzi zwykłe owner scoping.

Wolny odbiorca nie zatrzymuje publikacji do innych subskrybentów. Limity dotyczą wiadomości
oczekujących w kolejce aplikacji, poza pojedynczą aktualnie dostarczaną wiadomością
i buforami HTTP/2/TLS:

| Kolejka | Limit | Przepełnienie |
|---|---|---|
| Hub: osobny watch wątku lub overview | 256 wiadomości, 8 MiB zakodowanego protobuf | Odrzucenie kolejki i `DataLoss` dla tego watcha |
| Zsumowany overview | 256 wiadomości, 8 MiB protobuf | `DataLoss`; klient łączy się po świeży snapshot |
| Publisher liveness wątku i odebrane odpowiedzi pojedynczego linked RPC | 256 wiadomości, 64 MiB protobuf | `DataLoss`; odebrany RPC jest natychmiast anulowany u domu |
| Wyjście `Connect` | 16 oczekujących ramek danych RPC; 240 dodatkowych slotów sterujących, każda ramka do 64 KiB | Producent RPC czeka na opróżnienie kolejki; tylko przepełnienie ramek sterujących zamyka łącze |
| Wyjście `ConnectPreview` | 4 oczekujące fragmenty po 32 KiB i 140 dodatkowych miejsc na ramki sterujące | Producent czeka na miejsce. Przepełnienie przez ramki sterujące zamyka tylko sesję podglądu |
| BFF SSE | Próg kolejki 1 MiB UTF-8; dopuszczona jedna większa ramka snapshotu | Następna ramka przy nieopróżnionej kolejce przerywa stream i upstream |

Hub liczy rozmiar raz na publikację, niezależnie od liczby odbiorców; odbiorcy współdzielą
obiekt aktualizacji. Dla niezmiennych zdarzeń `item_delta` zachowuje też zakodowane bajty
pod słabym kluczem obiektu. Publisher używa ich do limitu kolejki i kodowania odpowiedzi
łącza. Identyczne zakresy scalania współdzielą gotową partię (do czterech wariantów pod
jednym słabym kluczem), a jeden timer obsługuje całe okno, bez odtwarzania przy każdej
delcie. Cache nie przechowuje historii i nie obejmuje mutowalnych snapshotów ani zmian
konfiguracji. Zmiana pól konfiguracyjnych nie dotyka `item_delta`; kodowanie Connect
na każdej subskrypcji pozostaje osobne.
Zwolniony bufor nie dostarcza częściowego stanu jako poprawnego checkpointu. Supervisor
zdalnego watcha naprawia `DataLoss` pustym kursorem; klient lokalny wznawia od ostatniego
atomowego kursora i dostaje deltę albo snapshot według ciągłości dziennika. Lustro po
przepełnieniu posługuje się dotychczasową polityką nowej generacji; zwykły reconnect
zachowuje ostatni commit. Unary akcji nie są automatycznie odtwarzane.

Obie strony zapisują rozpoczęcie i zakończenie subskrypcji na poziomie debug,
a wykryte stall/gap i wymuszoną resynchronizację na warn. Logi zawierają wyłącznie
id partnera/wątku, stronę, przyczynę, kod błędu i checkpoint/seq; bez nazw komputerów, adresów,
treści wątku, poświadczeń ani surowych komunikatów błędów. Planowe rewalidacje
starszego partnera i zmiany rewizji są debug.

Diagnostyka HTTP/2 po stronie klienta i listenera podaje liczbowy kod GOAWAY
i inicjatora (`local`/`peer`, a przy nieustalonej przyczynie `unknown`). Lokalny
abort zapisuje przyczynę, a błędy łącza obejmują kod RPC oraz rozpoznaną kategorię
(np. przepełnienie wyjścia, nieprawidłowa tożsamość/katalog relay, timeout handshake
lub heartbeat). Duży transfer zapisuje nazwę metody, liczbę bajtów i ramek.
Logi nie zawierają surowego komunikatu błędu, danych debug GOAWAY, nagłówków,
adresów, tokenów ani treści snapshotu.

`tests/integration/linked-thread-liveness.test.ts` używa dwóch gatewayów, osobnych
baz SQLite i przypiętego mTLS. Kontroluje utratę ramek aplikacyjnych bez
zrywania łącza: otwarty stream bez postępu/heartbeat, brakujące zdarzenie lub
checkpoint lustra, niezgodną bazę, pominięty fan-out metadanych, ponowne otwarcie,
nieudaną naprawę i partnera bez nowych ramek. Czasy są skrócone wyłącznie
w opcjach fixture. Pliki testów wielogatewayowych uruchamiamy kolejno.

### Odczyt i dostępność

Klient UI z własną kopią i `WatchThreadRequest.incremental` przekazuje jej `cursor`
bezpośrednio do domu online. Pozwala to uniknąć ponownej transmisji lokalnego lustra
gatewaya do telefonu/przeglądarki. Dom korzysta z tego samego owner-scoped dziennika
i reguł fallbacku co lustra. Nowy checkpoint jest odczytany atomowo z historią;
zwykłe zdarzenia na żywo go nie przesuwają. Klient bez kursora nadal korzysta ze
ścieżki mirror-first opisanej poniżej; starszy dom ignoruje nowe pola i wysyła pełny
snapshot. Offline odczyt nadal korzysta z pełnego lustra lokalnego gatewaya.

Online `GetThread` odpowiada z lokalnego lustra, jeśli ma wątek. `WatchThread` najpierw emituje
ten sam snapshot z addytywnym `ThreadUpdate.syncing` (800), a następnie przechodzi na żywy
strumień etapu 2, z przyrostowym pierwszym odczytem, gdy oba końce go obsługują.
Bez kopii w lustrze oba odczyty korzystają z domu jak dotąd. Listy nadal
korzystają z domu; lustro synchronizuje się niezależnie od otwartych kart.
Tryb `WatchThread.requests_only` pomija lustro i odczytuje bieżące pytania,
zgody i powiązane szczegóły na połączonym komputerze. Wymaga dostępnego domu.
Web pokazuje ciche „Syncing…” w zarezerwowanym miejscu paska; na telefonie pod etykietą komputera.
Identyczne itemy i tury zachowują
tożsamość przy zastąpieniu kopii stanem domu; wirtualizowana oś zachowuje kotwicę czytelnika.
Wszystkie akcje (także kolejka, zgody i zatrzymanie) nadal idą do domu, który sprawdza bieżący
stan i właściciela; lustro nigdy nie podejmuje decyzji wykonawczych. Starszy klient pomija
nowe pole i nadal może wykonywać te same trasowane akcje.
Po reconnect overview emituje addytywny `OverviewUpdate.computer_snapshot` (pole 802):
pełną widoczną listę wątków i metadane jednego partnera. UI zastępuje jego wiersze, więc usunięty
offline wątek nie zostaje na liście jako stara aktualizacja. Pojedyncze upserty nadal są emitowane
dla starszych klientów.
Offline `GetOverview`, `ListThreads` (także per projekt), `GetThread` i pierwszy snapshot
`WatchThread` czytają ostatnią zatwierdzoną generację. Po zmianie obecności strumień offline
kończy się; zwykły reconnect UI otwiera ponownie odczyt z domu. Niezsynchronizowany wątek
dostaje jasny błąd zamiast pustej historii.

Wątki pozostają na liście ze stonowaną ikoną komputera i zwykłym czasem aktywności. Pasek nad
composerem i karta podglądu pokazują krótki stan komputera, „read only” i czas zmiany obecności.
Panel pod ikoną informacji wyjaśnia brak kolejkowania i dostępność plików po połączeniu; działa myszą,
klawiaturą i dotknięciem. Composer, zgody, kolejka, kontynuacja tury, fork,
akcje tytułu i zatrzymywanie pracy są zablokowane. Worker partnera nie udaje online.
Zapisy zawsze przechodzą do domu i natychmiast odmawiają, gdy łącze jest niedostępne.

**Pliki:** lustro zawiera metadane załączników i referencje blobów z itemów/tur, ale **nie ich
bajty ani miniatury**. Online pobieramy zawartość z domu istniejącymi RPC; offline UI pokazuje
„Available when Laptop B is connected”, bez aktywnego pobierania. Istniejące widoki dużych
tekstowych blobów nadal mają ograniczenia podglądu opisane w UI. Załączniki przesłane wcześniej
na A nie stają się automatycznie zawartością lustra B.

Capabilities partnera są trwale zapisywane, żeby restart A zachował możliwość odczytu offline.
Partner bez `thread_mirror` zachowuje ostatnią listę w cache procesu, ale odczyt treści wymaga domu;
Settings → Linked computers wyjaśnia „Needs an update for offline reading”. Kolejny handshake zastępuje capability,
więc downgrade nie odsłania starego lustra offline. Unlink usuwa partnera, wszystkie generacje,
metadane i kursor na tej stronie; lokalne dane domu pozostają nietknięte.

### Weryfikacja

`tests/integration/thread-mirrors.test.ts`: dwa gatewaye i oddzielne bazy SQLite, prawdziwe mTLS
i skryptowane workery. Obejmuje istniejącą historię, żywe zmiany, kolejkę i metadane plików,
odczyt offline i szybką odmowę zapisów bez kolejki, wznowienie bez zmiany generacji, resync po
przycięciu dziennika i zmianie epoki, usunięcia/archiwizację oraz wymianę listy po reconnect,
błędny poprzednik fragmentu/checkpoint, przerwany i współbieżny resync, rekoncyliację źródła forka,
nowy core i listener A na tej samej bazie, fallback starszego partnera, owner scoping i Unlink.
Test współbieżnych transakcji blokujących turę i wątek chroni przed odwróceniem kolejności
blokad przez dziennik. Test kolejności handshake wstrzymuje zapis statusu połączenia i równocześnie
wywołuje `ListThreads`: pierwszą odpowiedzią musi być `welcome`, zanim łącze udostępni zdalne
wywołania lub subskrypcje luster. Test bezpieczeństwa tworzy rzeczywiste metadane sekretu w domu
i sprawdza ich brak w zapisanej binarnej projekcji partnera.
`thread-mirror-deltas.test.ts` sprawdza na 3000 itemów ograniczony transfer przy otwarciu
i publikacji, edycje/usunięcia, nieaktualną kopię, reconnect, przerwaną deltę, brak bazy,
lukę, zmianę epoki i starsze końce łącza. Nie dodaje testów UI.
Test przejścia z kursora na zdarzenia live obserwuje pojedynczy `WatchThread` domu przez
rzeczywiste łącze: czeka na początkową deltę, zakończenie tury i nowszy `watch_cursor`,
sprawdzając brak kolejnego snapshotu lub delty. Ponowne RPC nadzorcy po zmianie rewizji
jest prawidłową rewalidacją, objętą osobno przez `linked-thread-liveness.test.ts`.
Dziennik replikacji sprawdza `sqlite-replication-behavior.test.ts`.

## Konkretny protokół etapu 4

> **Zastąpione** przez [wspólną konfigurację](#konkretny-protokół-wspólna-konfiguracja).
> Opt-in per element, wektory wersji, pytania o konflikt, kopie lokalne po wyłączeniu udostępniania
> i capability `shared_config` znikają. Opis zostaje, bo opisuje dane migrowane z **0050_shared_config**
> ([migracja](#migracja-z-0050)). Sekrety ponownie szyfrowane kluczem odbiorcy i zapis przez własne
> handlery odbiorcy przechodzą do nowego projektu.

Historyczna implementacja, usunięta w etapie 3 wspólnej konfiguracji: `apps/gateway/src/computers/shared.ts`
(stan, wektory wersji, push/odbiór, konflikty),
runtime łącza, `api/routed.ts` (wspólna tożsamość projektu), migracja **0050_shared_config**,
kontrakty `SharedConfigService` w `canopy.link.v1` i `GetSharedConfig`/`ManageSharedConfig` w
`canopy.ui.v1`. UI: `apps/web/src/lib/features/computers` (`ShareSetting`, `ShareScope`,
`ConflictDialog`, `SharedConfigOverview`) i `providers/SharedInstance.svelte`.

### Elementy i ich pola

*(Zastąpione: wspólne jest wszystko, co nie dotyczy maszyny.)* Udostępnianie jest **opt-in per element**
(przełącznik „Share with linked computers”). Klucze są takie
same na każdym komputerze:

| Klucz | Wspólne pola | Zostaje na komputerze |
|---|---|---|
| `instance:<harness>:<id>` | nazwa, rodzaj, endpoint, kolor, klucz API, zmienne (także sekretne) | ścieżki CLI, katalogi, argumenty, własne logowanie, workery i ich nadpisania, stan instalacji CLI |
| `models:<harness>:<id>` | ulubione, ukryte, pokazane i własne modele instancji | — |
| `settings:appearance` | dawne wartości domyślne schematu, palet i szerokości czatu, dla starszych klientów i pierwszego importu | bieżący wygląd klienta, układ paneli i paska bocznego |
| `settings:thread_defaults` | dostawca, instancja, uprawnienia, modele | domyślny workspace, wybór konfigurowalnego agenta ACP i jego model |
| `settings:timezone` | strefa IANA | — |
| `settings:text_generation` | instancja, model, wysiłek, instrukcje tytułów | — |
| `project:<uuid>` | tożsamość (to samo id) i nazwa | workspace'y, ustawienia projektu |

Wbudowanego logowania urządzenia (`native`) nie udostępniamy jako definicji; jego listy modeli tak.
Listę modeli innej instancji można udostępnić dopiero razem z instancją. Nigdy nie są synchronizowane:
ścieżki CLI, logowania natywne, workspace'y, adresy, porty, ustawienia desktopu, konta connectorów
i stan instalacji CLI. UI pokazuje to przy connectorach i ustawieniach desktopu znaczkiem „This computer”.

Nowa wspólna instancja jest u odbiorcy włączona na wszystkich jego workerach (`all_workers`), żeby od razu
działała; dalszy wybór workerów jest lokalny. Gdy żaden worker odbiorcy jej nie uruchamia (brak CLI),
szczegóły instancji wyjaśniają to ostrzeżeniem.

### Stan i wersje

`computer_shared_items` przechowuje per element: `shared`, **wektor wersji** (`{node_id: licznik}`),
skrót SHA-256 kanonicznego JSON-a wspólnych pól, komputer i czas ostatniej zmiany, mapę
`secrets.id → token` oraz notatkę o lokalnej kopii. Wartości pozostają w swoich tabelach
(`provider_instances`, `user_settings`, `projects`). Każda strona co heartbeat (oraz od razu po zapisie
przez UI: `SaveProviderInstance`, `DeleteProviderInstance`, `SetInstanceModels`, `UpdateUserSettings`,
`RenameProject`, `ArchiveProject`) porównuje skrót z bieżącą wartością; zmiana podbija jej licznik
w wektorze. UI pokazuje sumę wektora jako wersję i komputer, który zmienił element ostatnio.

`computer_shared_acks(owner, node_id, item_key, digest, shared)` zapamiętuje, co partner potwierdził.
`computer_shared_conflicts` trzyma pytania do czasu odpowiedzi. Obie tabele mają `ON DELETE CASCADE`
do `computer_peers`.

### Protokół

Capability **`shared_config`**; `COMPUTER_LINK_PROTOCOL` zostaje 1 (zmiana addytywna, negocjowana
funkcją, jak w etapach 2–3). `SharedConfigService.PushSharedConfig(SharedConfigPush)` jest wewnętrzną
metodą transportu `RemoteRequest`/`RemoteResponse` po przypiętym mTLS, obsługiwaną tylko przy
capability obu stron i aktywnym partnerze. Każda strona wysyła partnerowi elementy, których
potwierdzony skrót różni się od bieżącego (po każdym handshake — wszystkie), w kolejności instancje,
modele, ustawienia, projekty. `SharedItem` niesie klucz, `shared`, wektor, skrót, kanoniczny JSON
pól bez wartości sekretów, autora i czas, a dla wyłączonych: powód (`deleted`).

Odbiorca dla każdego elementu (pod jedną blokadą stanu, nigdy trzymaną w czasie wywołania partnera):

- ten sam skrót → `same` (scala wektory, usuwa ewentualne pytanie);
- element już wspólny: wektor nadawcy nowszy → zastosowanie przez własne handlery
  (`SaveProviderInstance`, `SetInstanceModels`, `UpdateUserSettings`, `RenameProject`, nowy projekt
  z tym samym id) → `applied`; własny nowszy → `newer` (odeśle swój); **współbieżne → `conflict`**;
- pierwsze udostępnienie: brak elementu lub wartość domyślna → `applied`; inna istniejąca wartość →
  `conflict` (nie nadpisujemy po cichu lokalnej instancji ani wyglądu);
- brak wymaganego sekretu → `secrets` (nadawca kasuje potwierdzenie i wysyła ponownie z sekretami).

Odpowiedź `applied`/`same` zawiera wektor odbiorcy: nadawca go scala i usuwa własne pytanie o ten
element, gdy obie strony mają już tę samą wartość. Bez tego pytanie po stronie, która nie rozstrzygała,
zostałoby na zawsze, a jej następna zmiana wyglądałaby na współbieżną.

### Sekrety

Klucz API i zmienne sekretne przechodzą **tylko dla elementów oznaczonych jako wspólne** i tylko wtedy,
gdy partner nie potwierdził tej wartości. Nadawca odszyfrowuje je swoim `CANOPY_SECRETS_KEY`, łącze mTLS
je szyfruje, odbiorca zapisuje je nowym wierszem `secrets` zaszyfrowanym **własnym** kluczem (inny
ciphertext). Wartość identyfikuje losowy token (nie skrót sekretu), wspólny dla kopii tej samej wartości;
skrót elementu obejmuje tokeny, więc zmiana klucza jest zmianą elementu. Sekrety nie trafiają do UI,
BFF, logów, workerów innych niż własne odbiorcy (te dostają je jak przy każdej instancji) ani do
modeli. W pytaniu konfliktu sekrety drugiej strony są przechowywane zaszyfrowane kluczem odbiorcy,
a UI widzi wyłącznie „Set”, „Not set” albo „A different key”.

### Konflikty

*(Zastąpione: wersje per pole i historia z „Restore”, bez pytań.)* Ta sama wspólna rzecz zmieniona na dwóch komputerach bez połączenia daje po ponownym połączeniu
pytanie na obu („Keep this computer’s” / „Keep Laptop B’s”), z różniącymi się polami obu wersji.
Nie ma last-writer-wins: każdy komputer zachowuje swoją wartość do odpowiedzi. Zmiany różnych
elementów (np. strefa na A, nazwa projektu na B) przechodzą same. Pytania są trwałe (restart ich
nie gubi), widoczne w Settings → Linked computers („Needs your decision”), przy elemencie
(ostrzeżenie z „Choose a version”) i jako znaczek na listach instancji i projektów.

Odpowiedź jest nową wersją, która widziała obie: wektor = scalenie obu + licznik tego komputera.
„Keep this computer’s” wysyła lokalną wartość, „Keep Laptop B’s” stosuje zapisaną wersję B (z jej
sekretami) i wysyła ją jako tę samą wartość. Druga strona przyjmuje ją bez pytania i usuwa swoje.
Gdy obie strony jednocześnie odpowiedzą przeciwnie, wektory znów są współbieżne i pytanie wraca —
świadomie, zamiast zgadywać.

### Wyłączenie, usunięcie, rozłączenie

*(Zastąpione: nie ma wyłączenia udostępniania, usunięcie jest wspólne, a Unlink zachowuje wartości
na obu komputerach.)*

- **Wyłączenie udostępniania** na jednym komputerze wyłącza je na wszystkich; każdy zachowuje swoją
  bieżącą wartość jako **kopię lokalną** (z kluczem API zaszyfrowanym własnym kluczem). UI: „Laptop A
  stopped sharing it. This computer keeps its own copy.” Wyłączenie wygrywa z równoczesną zmianą bez
  pytania i usuwa pytania o ten element.
- **Usunięcie** (instancja) lub **archiwizacja** (projekt) wspólnego elementu działa jak wyłączenie
  z powodem `deleted`: na innych komputerach nic nie jest kasowane ani archiwizowane (mogą tam być
  wątki), kopia staje się lokalna („Deleted on Laptop A. This computer keeps its own copy.”).
- **Unlink** usuwa potwierdzenia i pytania dotyczące tego komputera (kaskada). Wartości i flagi
  udostępnienia zostają na obu komputerach; ponowne sparowanie zaczyna jak pierwsze udostępnienie.

### Projekty jako wspólna tożsamość

*(Zastąpione: [projekty](#projekty-jako-tożsamość) mają globalne id z mapowaniem lokalnych rekordów.)*
Scalanie pickerów po git origin pozostaje niezależne od konfiguracji: samo zgodne origin nie włącza
udostępniania. Migrację konfiguracji projektów wprowadza etap 3 wspólnej konfiguracji.

Wspólny projekt ma to samo id na każdym komputerze. Gateway nie kwalifikuje go sufiksem węzła
(`globalize`), dopuszcza je w wywołaniach do partnera (`unqualify` z listą globalnych id) i pokazuje
projekt raz, z workspace'ami wszystkich połączonych komputerów (kwalifikowanymi). Dotyczy to też
strumienia overview: każda aktualizacja wiersza wspólnego projektu, także własna (zmiana nazwy,
zmiana workera, synchronizacja konfiguracji), wychodzi ze scalonymi workspace'ami; seria aktualizacji
czyta overview raz. Sam wiersz tego komputera schowałby workspace'y partnera i picker nowego wątku
pokazałby „No worker”. Wątki partnera
w tym projekcie są w nim na liście; nowy wątek na workerze B w projekcie wspólnym trafia do B
z tym samym id projektu.

Strefa czasowa jest jak dotąd brana z urządzenia przeglądarki. Gdy jest wspólna, ostatnie urządzenie,
które ją zgłosi, ustawia ją na wszystkich połączonych komputerach; kto chce różnych stref, zostawia ją
lokalną.

### Partner bez capability

Starszy partner zachowuje etapy 1–3; jego konfiguracja zostaje u niego. `SharedConfigSnapshot`
zawiera `needs_update_node_ids`, a przy wspólnym elemencie UI pisze „Laptop B needs an update to share
configuration and keeps its own”. Kolejny handshake z capability rozpoczyna synchronizację.

### Weryfikacja

`tests/integration/shared-config.test.ts`: dwa prawdziwe gatewaye z osobnymi bazami SQLite
i kluczami sekretów, mTLS. Obejmuje instancję z kluczem API (inny ciphertext, odbiorca odszyfrowuje,
klucz A nie; profil z kluczem na workerze B; brak klucza w odpowiedziach BFF i w logach), listy
modeli, wygląd (pierwsze udostępnienie z pytaniem), domyślne ustawienia wątków bez workspace'u,
strefę, projekt z tym samym id (raz na liście, nowy wątek na workerze A z UI B), brak
nieudostępnionej instancji u partnera, konflikty po edycjach offline rozstrzygnięte w obie strony
(także sekret z zapieczętowanej wersji), łączenie zmian bez konfliktu, trwałość pytania po restarcie
obu runtime'ów, wyłączenie i archiwizację, partnera bez capability oraz Unlink.
Bez testów UI.

Odroczone po etapie 4: sekrety wątków partnera (nadal per komputer), ustawienia
projektu (domyślne wątku w projekcie), kompozytor i układ sidebara, scalanie pól wewnątrz jednego
elementu (konflikt dotyczy całego elementu), dostępność CLI instancji na innym komputerze widoczna
z tego komputera (UI pokazuje stan własnych workerów).

## Konkretny protokół etapu 5

Implementacja: `computers/agents.ts`, `computers/bot-mirror.ts`, routing API i migracja
**0051_linked_agents**. Rzeczy wykonawcze nadal mają dokładnie jeden dom. Lustra botów i odwołania
szyny nie są drugim runtime'em, lokalnymi botami ani outboxem komend dla partnera.

### Zgodność i dozwolone wywołania

Capabilities **`remote_bots`** i **`agent_bus`** są negocjowane osobno. `COMPUTER_LINK_PROTOCOL`
pozostaje **1**: zmiany proto są addytywne, nowe usługi wewnętrzne używają istniejącego
`RemoteRequest`/`RemoteResponse` i są wywoływane wyłącznie przy capability obu stron.
Starszy partner zachowuje wcześniejsze funkcje; próba nowej operacji daje „needs an update”.

`remote_bots` rozszerza jawną listę `SERVED` o `ListBots`, `GetBot`, `WatchBotConversation`,
`SendBotMessage`, `SetBotMessageReaction`, `AnswerBotApproval`, `UpdateBot`, `InterruptBot`, `RetryBot`, `MarkBotRead`,
`ArchiveBot`, `UnarchiveBot`, `DeleteBot`, `ReadBotExchange`, `SetBotRoutineEnabled`,
`DeleteBotRoutine`, `CancelBotReminder`, `GetBotProviderInstances` oraz wewnętrzny `WatchBotMirror`.
Tworzenie bota na innym komputerze dodaje etap 7 wspólnej konfiguracji. Administracja connectorów,
sekretów i MCP nie należy do protokołu botów.
`GetBotProviderInstances` wymaga odczytu bota i zwraca tylko id, nazwy, typy, kolory i wybory modeli
instancji jego domu, bez endpointów, env i kluczy. BFF: `GET /api/bots/:botId/providers`.

Id bota, zgody, rutyny, przypomnienia i wymiany używają sufiksu domu jak w etapie 2;
`Bot.node_id` ma numer **800**. `ListBots` sumuje własne boty i boty bezpośrednich partnerów.
Wywołanie partnera korzysta tylko z lokalnych handlerów domu, bez agregacji i routingu do trzeciej
maszyny. Odpowiedź normalizuje odwołania powrotne do własnych lokalnych id.

### Rozmowa i odczyt offline

Klient UI może zachować snapshot rozmowy lub wymiany wraz z kursorem
`bot_view_changes`. Online kursor przechodzi bez zmiany przez trasę stage 2 do
domu bota; identyfikatory wiadomości nadal podlegają kwalifikacji. Cache urządzenia
pokazuje treść natychmiast, a dom potwierdza stan sterowania i wysyła przyrost
historii. Inny dom po przeniesieniu ma inną epokę, więc wysyła pełny stan.
Starsze domy ignorują opt-in i odpowiadają pełną historią. Offline pozostaje pełny
odczyt lustra; lokalny cache nie nadaje praw do wysyłania ani odpowiadania na karty.

Online rozmowa i karty idą na żywo do domu; edycja, rutyny, przypomnienia, granty connectorów,
wnioskowanie i ukryte notatki przekazania wykonują się wyłącznie tam. Nagłówek rozmowy nie powtarza
`MachineBadge`; panel szczegółów i ustawienia zachowują `BotHome`, który wyjaśnia
„Runs on Laptop B. Routines and reminders stay there.”.
Ostrzeżenie o odczycie offline jest w przewijanej rozmowie pod nagłówkiem; żaden komunikat nie
poprzedza paska okna macOS. Zarządzanie autoryzacją kont kieruje na komputer domu. UI nie używa katalogu
connectorów A w rozmowie bota z B. Wzmianki w composerze obejmują boty tego samego domu;
bot może adresować inne komputery narzędziem `send_bot_message`.

`LinkedAgentsService.WatchBotMirror(MirrorRequest{cursor})` wykorzystuje transport, fragmentację,
anulowanie i model atomowej podmiany lustra etapu 3. Co sekundę dom czyta pełne `BotConversation`
wszystkich swoich botów (także archiwalnych). Kursor jest SHA-256 uporządkowanych snapshotów.
Równy kursor nie przesyła nic; zmiana przesyła **pełną podmianę**, nie przyrost dziennika.
`BotMirrorUpdate` otwiera partię, wysyła nagłówek każdej rozmowy oraz osobne wiadomości, karty,
rutyny i przypomnienia, zamyka rozmowę i zatwierdza partię. Zerwana partia nie zmienia lustra.
Blokada wiersza partnera serializuje commit z Unlink. Tabele `computer_mirror_bots` i
`computer_bot_mirror_state` mają kaskadę do partnera; restart zachowuje ostatnią pełną kopię.

Offline `ListBots`, `GetBot`, `WatchBotConversation` i podgląd wymian czytają lustro. UI pokazuje
powód z obecności i ostatni kontakt, wyszarza wiersz, blokuje composer, karty, ustawienia i akcje
rutyn/przypomnień. Po powrocie łącza odczyt wraca do domu. Żaden zapis nie trafia do lustra.

#### Podgląd zleceń bota

Dom bota odczytuje bieżące tury razem z oczekującymi zgodami dla wątków
utworzonych przez bota na osiągalnym komputerze. Ustawia
`ListThreadApprovalsRequest.include_preview_turns` (3). Dom wątku sprawdza
właściciela, moduły, aktywne powiązanie z botem i zgodność identyfikatora
wywołania z turą w kolejce lub w trakcie pracy. W polu
`ListThreadApprovalsResponse.preview_turns` (2) zwraca identyfikatory
wątku, tury, projektu i wywołania. Starszy dom pomija to pole.

Dom bota porównuje odpowiedź z zapisanym wynikiem zlecenia i sprawdza
pochodzenie rozmowy oraz aktualny zakres projektów.
W [`BotConversation.preview_turns`](ui-api.md#aktywność-w-rozmowie) obok
identyfikatorów wątku i tury dla Desktop pojawia się nazwa komputera z karty
zgody. Oba identyfikatory wskazują komputer wątku, także gdy
rozmowę otwarto przez komputer bota. Na komputerze wątku oba są lokalne.
Podgląd używa zwykłej trasy do domu wątku.

Przy bezpośrednim `use_desktop`, `use_browser` lub `use_device` wpis
w `BotConversation.preview_turns` ma pusty `thread_id`. Wskazuje turę bota,
komputer, workera i aplikację lub urządzenie. Pole `direct_tool` ma wartość
`browser`, `device` albo pozostaje puste dla Desktop.
`WatchAgentPreview` z identyfikatorem bota i tury trafia na komputer bota.
Jego gateway odczytuje cel z zakończonych operacji i pobiera zrzuty przez
`RunAgentTool`. Podgląd nie przyjmuje poleceń sterowania.
Właściciel zatrzymuje tę turę przez `InterruptBot` z `expected_turn_id`. Przesłanie
takiego żądania na inny komputer wymaga obsługi `targeted_bot_interrupt_v1`
na komputerze bota. Starszy gateway mógłby zatrzymać kolejną turę.

Zakończenie tury usuwa ją z kolejnego odczytu bez oczekiwania na raport.
Odłączenie relacji lub utrata połączenia również usuwa źródło.
Lustro rozmowy pomija listę tur podglądu przy publikacji, zapisie i odczycie.

### Wywołania szyny i autoryzacja

Wewnętrzne `LinkedAgentsService.CallAgentBus(LinkedAgentCall)` jest dostępne wyłącznie po
przypiętym mTLS, dla aktywnego partnera z `agent_bus`. Niesie uuid wywołania, lokalne id i rodzaj
aktora (`thread`/`bot`), `hops`, operację i JSON argumentów. Nie jest publiczną metodą API.
Operacje obejmują `spawn`, `send`, `get_thread`, `read_thread`, `answer`, `interrupt_thread`,
`close_thread`, `question`, `report` i `send_isolated_bot_message`. Dom odbiorcy
bez obsługi izolowanej operacji odrzuca takie wywołanie. Nie ma arbitralnego wywoływania
handlerów ani routingu dalej.

Przy `bot_turn_permission_v1` gateway bota wywołuje `check_bot_permission` przed
wykonaniem narzędzia. Przy `decide_bot_permission` dom wątku ponownie sprawdza,
czy prośba nadal oczekuje i czy turę uruchomił ten bot z tego komputera.
Zapisuje decyzję razem z kwalifikowanym identyfikatorem bota.
Prośba `PERMISSION` dla `ssh_shell` nie trafia do bota ani agenta rodzica.
Dom wątku odrzuca również odpowiedź przekazaną przez drugi gateway,
ponieważ łącze nie przenosi tożsamości użytkownika UI. Właściciel może
odpowiedzieć w aplikacji połączonej bezpośrednio z domem wątku.

`list_agents` pokazuje nazwy komputerów, status/błąd, projekty/workspace'y, workery, boty i modele.
Katalogi botów również oznaczają dom nazwą. Model przekazuje kwalifikowane id bez zmian:
`spawn_thread(workspace_id, project_id?, ...)` tworzy dziecko na B, `send_message(thread_id, ...)`
pisze do wątku, a `target_kind: "bot"` adresuje bota. Bot używa swoich `start_thread`,
`send_message`, `send_bot_message` i `answer_interaction`. Odczyty zachowują sufiksy id w wynikach.

Przed przyjęciem zlecenia użytkownika gateway sprawdza ustawienie modułu,
również gdy klient przesyła kwalifikowane ID lub korzysta ze starszej wersji.
Docelowy gateway sprawdza własne ustawienie przed wykonaniem żądania.
Wystarczy wyłączenie na jednym końcu, aby zablokować np. wysłanie wiadomości
lub utworzenie wątku. Wyłączenie Threads kończy otwarty podgląd plików
na żywo i zwalnia nasłuch systemu plików na workerze. Ten sam warunek obowiązuje komunikację wątek ↔ wątek
i bot ↔ bot, w tym powrotne raporty i pytania. Odczyt zapisanej historii
przez właściciela oraz przerwanie pracy pozostają dostępne. Przy połączeniu
z wcześniejszą wersją kontrolę wykonuje ten koniec, który obsługuje
wyłączanie pracy modułu.

Przy wywołaniach bot ↔ wątek oba domy sprawdzają, czy właściciel włączył Threads i Bots.
Dotyczy to także odczytów, decyzji o uprawnieniach oraz powrotnych raportów i pytań.
Rodzaj stron raportu lub pytania pochodzi z zapisanej referencji wywołania.
Wyłączenie modułu Threads albo Bots na dowolnym końcu łącza wstrzymuje również
przesyłanie jego historii. Komputery ogłaszają zmianę przez istniejący kanał
`hello` i zamykają aktywne subskrypcje tego modułu. Po włączeniu obu końców
wznawiają synchronizację od ostatniego zapisanego kursora. Połączenie między
komputerami i synchronizacja ustawień nadal działają.

Odczyt wykonywany przez agenta oznacza zależność między modułami w żądaniu RPC;
odczyt transkryptu kończy się po jednym snapshocie. Przy wyłączonym module zwykła decyzja
o karcie bota na zdalnym domu wymaga obsługi `bot_thread_access_v1`, aby wskazane id
nie zostało zinterpretowane jako zgoda na interakcję wątku. Pełne rozróżnienie odczytów
agenta od odczytów użytkownika wymaga wersji obsługującej te pola na komputerze agenta.

Gateway A sprawdza właściciela wątku/worker, głębokość, `hops`, limit dzieci i sufit permissions
rodzica. Zdalne dzieci zarchiwizowane lub usunięte w domu zwalniają miejsce w limicie;
gdy ich dom jest niedostępny, slot pozostaje zajęty do ponownego odczytu. Zdalny fork jest
odrzucany: kontekst należy podać w prompcie. Gateway B sprawdza aktywnego
partnera pod blokadą, argumenty, własność i placement workspace'u, katalog modelu i stan workera;
tworzy wątek i trwałe komendy dopiero u siebie. Dziecko ma lokalny root fragmentu oraz jawne
`remote_parent_ref`/`remote_parent_kind`, zamiast fałszywego lokalnego rodzica; worker i reguły
narzędzi widzą głębokość 1, więc nie może tworzyć wnuków. `computer_agent_calls` trzyma kierunek,
aktora, cel, turę/steer, wynik i stan raportu; uuid wywołania deduplikuje przyjęcie po obu stronach.
Tury przez łącze mają `trigger=linked_agent`, `linked_call_id` i dodatnie `hops`; fallback steera
zachowuje to pochodzenie i aktualizuje obserwowaną turę.

Pominięte `send_message.delivery` dla wątków próbuje wejść do bieżącej tury
rodzica lub dziecka, gdy relacja jest nadal dołączona. Kierunek dziecko → rodzic
sprawdza `remote_parent_ref` rodzaju `thread` i brak odłączenia; rodzic → dziecko
sprawdza własne wychodzące odwołanie `parent_link` do wątku na tym partnerze.
Jawne `queue` zostaje kolejką. Boty, wątki niezwiązane i odłączone relacje
zachowują domyślną kolejkę. Bez aktywnej tury albo po odmowie steera wiadomość
przechodzi istniejącą ścieżką następnej tury.

Zdalne `wait_threads` odpytuje podsumowania i stan pytań. Nie odbiera ani nie
zużywa jawnych wiadomości w wyniku oczekiwania, jak lokalny `wait_threads`;
zdalna wiadomość nadal korzysta ze steera albo kolejki. Ta zmiana domyślnego
dostarczenia nie rozszerza semantyki zdalnego oczekiwania.

`LinkedAgentCall.sender` przenosi snapshot nadawcy (`AgentSender`): tytuł wątku albo nazwę,
kształt i kolor bota oraz dostawcę/model. Dom odbiorcy kwalifikuje id nadawcy według
uwierzytelnionego partnera i zapisuje snapshot w `input.sender`, obok `note` i `message`.
Metadane służą wyłącznie prezentacji; nie zastępują kontroli właściciela ani relacji szyny.
UI pokazuje autora z odnośnikiem i cichą nazwą komputera, a w dymku samą wiadomość.
Pełna koperta z ostrzeżeniem o niezaufanych danych pozostaje wejściem modelu.

Zdalne narzędzie bota zapisuje znacznik `bot_tool_calls.linked_remote` i stan `running` pod
kontrolą dzierżawy, a następnie zwalnia lokalne blokady przed wywołaniem partnera. Dzięki temu
dwa boty mogą równocześnie pisać do siebie. Wynik zapisuje dom źródłowy. Restart przy nieznanym
wyniku przerywa takie wywołanie, zamiast ponawiać zapis, tak samo jak zdalne MCP.

Partner ma pełny dostęp w opisanym modelu jednego użytkownika; nie przekazujemy poświadczeń
pracownika, dostawcy ani konta connectora. **Polityka narzędzi bota nadal działa na jego domu**:
`always`, operacje wrażliwe i podwyższenie permissions czekają na jego kartę, także dla zdalnego
spawn/odpowiedzi. Karta wskazuje komputer. Dopiero zatwierdzone narzędzie wysyła żądanie do B;
B stosuje własne walidacje i lokalne granty. Odpowiedź użytkownika z UI A na kartę bota B jest
trasowana na B i dopiero B wznawia model lub narzędzie. Sekrety nie wchodzą do tych żądań ani luster.

#### Agent Browser i Agent Device dla bota

W prywatnym czacie z właścicielem `use_browser` otwiera osobną przeglądarkę,
a `use_device` steruje wskazanym urządzeniem. Obie operacje działają przy
wyłączonym module Threads, bez tworzenia wątku i bez projektu na komputerze
workera. Browser wymaga dostępu bota do sieci. Wyłączenie go daje w
`list_workers` stan `direct_tools.browser = web_access_disabled`.

Dom bota pyta właściciela o zgodę na czas jednej odpowiedzi, także przy
**Full access**. Dla każdego narzędzia i workera obowiązuje osobna zgoda.
Dla Device obejmuje ona również platformę i identyfikator urządzenia.
Zapamiętana reguła dotyczy tej samej wersji uprawnienia na workerze.

Oba gatewaye wymagają bezpośredniego łącza mTLS, **Share configuration**
w obu kierunkach i obsługi `bot_automation_grant_revision_v1`. Worker musi
zgłosić `bot_automation_v1`, a dla Device także `remote_device_v1`.
Dom bota pobiera bieżące uprawnienia przez `GetOverview` z `bot_automation`.
Gdy brakuje aktualnej listy urządzeń, dom workera prosi o nią na aktywnym
połączeniu i czeka do 5 sekund. Dłuższe wykrywanie może zakończyć się
w tle. Kolejny odczyt uwzględni wynik.

W `list_workers` bot widzi tylko uruchomione urządzenia iOS i Android
udostępnione dla **No project**. Fizyczne urządzenie wymaga dodatkowo
wskazania jego stabilnego identyfikatora na komputerze workera. Symulatory
i emulatory również wymagają zgodnego identyfikatora i platformy z bieżącej
listy. Identyfikator urządzenia pozostaje niezmieniony przy przesyłaniu
między komputerami, także gdy jest w formacie UUID.

Przy każdej operacji i klatce podglądu dom bota przesyła przez `RunAgentTool`
wersję z karty jako `expected_bot_grant_revision`. Dla Device jest to
wersja udostępniania. Dom workera sprawdza właściciela, aktualne połączenie
i możliwości workera, gotowość narzędzia, grant i cel przed wysłaniem
polecenia oraz przed zwróceniem wyniku. Zmiana udostępniania Device albo
wyłączenie i ponowne włączenie narzędzia unieważnia poprzednią zgodę.
Gateway odrzuca również wynik operacji w toku.

Sesje `browser-<UUID karty>` i `device-<UUID karty>` są oddzielne od sesji
wątków. Po zakończeniu odpowiedzi dom bota wysyła `release`. Przy cofnięciu
dostępu dom workera sam zleca zwolnienie aktywnych sesji tego narzędzia.
Zwolnienie sesji Device pozostawia aplikację otwartą. Utrata połączenia
może opóźnić sprzątanie do wygaśnięcia sesji na workerze.

#### Zgoda na Agent Desktop dla bota

W prywatnej rozmowie z właścicielem bot może wywołać `use_desktop` bez
tworzenia wątku. Na wybranym komputerze wystarczy gotowy i włączony
Agent Desktop. Bot nie potrzebuje na nim projektu, katalogu roboczego
ani instancji dostawcy. Pierwsza operacja na danym komputerze wymaga
zgody właściciela także przy **Full access**. Zgoda obejmuje kolejne
operacje tej samej tury bota na tym workerze. Właściciel może zapisać
regułę dla tego bota i komputera.

Gdy bot może używać pulpitu, `list_workers` pobiera aktualny stan osiągalnych
komputerów równolegle. Pierwsze wywołanie nie wymaga wcześniejszego otwarcia
listy w aplikacji. Pole `agent_tools.desktop` wskazuje m.in. brak bezpośredniego
łącza (`direct_link_required`) lub wyłączone współdzielenie konfiguracji
(`share_configuration_required`).

Gateway bota wysyła każdą operację osobno przez `RunAgentTool`. Na innym
komputerze obowiązują te same warunki co w **Settings → Agent tools**.
Oba gatewaye sprawdzają bezpośrednie połączenie z włączonym
**Share configuration**. Gateway bota wybiera połączenie obsługujące
`bot_desktop_grant_revision_v1`. Starszy odbiorca mógłby pominąć wymaganą
wersję uprawnienia, więc gateway odrzuca taką próbę przed wysłaniem.

Karta dla bieżącej tury zawiera wersję uprawnienia workera z
`WorkerAgentTool.desktop_grant_revision`. Także przy zapisanej regule
gateway bota przekazuje tę wersję jako `expected_desktop_grant_revision`
przy każdej operacji i klatce podglądu. Gateway workera przed wysłaniem
polecenia i przed zwróceniem wyniku sprawdza właściciela, bieżącą rejestrację
workera, zgodność wersji narzędzia, gotowość i nieprzerwany dostęp.
Wyłączenie i ponowne włączenie Agent Desktop unieważnia zgodę dla tej tury.
Bot nie dostanie również wyniku operacji, podczas której zmieniono dostęp.
Reguła na komputerze bota może nadal zatwierdzić nową turę.

Do wykonania operacji przez MCP oba gatewaye muszą dodatkowo obsługiwać
`linked_desktop_mcp_v1` na tym samym łączu, a worker docelowy
`remote_desktop_mcp_v1`. Zasady te obowiązują też dla wątków.
Sterowanie fizyczne i praca przy blokadzie zależą od osobnych ustawień
na komputerze docelowym. Ich zmiana unieważnia rewizję dostępu.
Starsze połączenie z obsługą rewizji pozwala na podstawowe operacje w tle.
Jeśli celem jest Linux lub nie udało się potwierdzić systemu, `press` i `open`
wymagają [aktualnego protokołu MCP](protocol.md).

Kolejne operacje bota korzystają z sesji `bot-<UUID tury>`.
Ta sesja działa również po wyłączeniu
modułu Threads na komputerze workera. Operacje na sesjach wątków
z identyfikatorem UUID nadal wymagają tego modułu. Po utracie połączenia
gateway nie ponawia akcji ani nie wybiera innego komputera. Zatrzymanie
tury nie cofa operacji już przekazanej do aplikacji.

**Delegacja do wątku** nadal wymaga dostępu do projektu.
Gdy bot w prywatnym czacie zleca pracę przez `start_thread` z
`required_agent_tool="desktop"`, jego gateway sprawdza zgodę właściciela
na użycie wskazanego komputera przez tego bota. Przed utworzeniem wątku
gateway workera sprawdza zgodność workspace’u z workerem i wysyła
`check_bot_desktop` bezpośrednio do gatewaya bota. Potwierdzenie wymaga
aktywnego wywołania do tego partnera, właściwego identyfikatora bota, workera
i workspace’u oraz zatwierdzonej karty lub nadal obowiązującej reguły.
Przez pośrednika lub bez potwierdzenia nie można uruchomić takiego zadania.

Gateway workera zapisuje potwierdzenie dla pierwszej tury wątku wraz
z wersją uprawnienia workera. Przy każdej akcji Desktop sprawdza lokalnie
powiązanie tury ze zleceniem i połączonym komputerem. Nadal obowiązują
uprawnienia wątku, dostęp workera oraz zgody na poszczególne czynności.
Wyłączenie i ponowne włączenie Agent Desktop na workerze unieważnia
wcześniejsze potwierdzenie. Cofnięcie reguły na komputerze bota blokuje
jej użycie przy kolejnych zleceniach. Aby przerwać już przyjęte zadanie,
wybierz **Stop task** w czacie albo **Stop** w wykonującym je wątku.
Gateway przekazuje z czatu zarówno identyfikator wątku, jak i oczekiwanej
tury. Gdy drugi komputer nie obsługuje `targeted_interrupt_v1`, odrzuca
żądanie przed wysłaniem. Starszy odbiorca mógłby pominąć identyfikator
tury i zatrzymać kolejne zadanie.

Zwykły start wątku przez bota, późniejsze wiadomości i dopiski bota
do trwającej tury nie dają dostępu do pulpitu. Gdy wątek zleca pracę
kolejnemu wątkowi, gateway sprawdza pochodzenie jego bieżącej tury.
Jeśli uczestniczył w niej bot, odbiorca zapisuje to przy zleceniu.
Dotyczy to także samodzielnego wątku, dopisku do trwającej tury oraz
powrotnych raportów i pytań. Nowa, niezależna tura właściciela
zachowuje własne uprawnienia.

Zaktualizowany gateway nadal przyjmuje zwykłe `spawn` i `send` ze
starszego komputera. Bez potwierdzonego pochodzenia tury nie pozwala
jej użyć pulpitu. W przeciwnym kierunku gateway oznacza zlecenia
z udziałem bota operacjami `spawn_bot_thread`, `send_bot_thread`
i `start_bot_thread`. Pytania i raporty do wątku z takiej tury lub
z tury o nieustalonym pochodzeniu wracają przez `question_from_bot_task`
i `report_from_bot_task`. Starszy odbiorca odrzuca te operacje, bo nie
potrafi zagwarantować ograniczenia dostępu do pulpitu. W takim przypadku
wynik lub pytanie można odczytać w wątku wykonującym zadanie.

### Pytania, raporty i rozłączenie

Pytania dziecka (`InteractionRequest` oraz `ask_user`) z trasą `parent` trafiają do rodzica na A
z nazwą maszyny, kwalifikowanym `thread_id` i `request_id`. Odpowiedź jest walidowana i dostarczana
przez dom dziecka. Wątki mogą sterować tylko własnymi zdalnymi dziećmi; odpowiedź narzędzia bota
zachowuje wymaganie jego lokalnej zgody. Człowiek może zawsze odpowiedzieć w UI domu.

Odpowiedź na prośbę wątku o sekret oraz jego odwołanie (`AnswerThreadSecret`,
`RevokeThreadSecret`) wymagają bezpośredniego, przypiętego łącza z domem prośby.
Gateway nadawcy sprawdza trasę przed zakodowaniem żądania i zapisaniem pierwszej ramki.
Przy połączeniu przez pośrednika właściciel może wykonać tę operację na domu wątku.

Zakończenie wskazanej tury wysyła raport do źródła; bot↔bot ma też `exchange_id` i czytelny podgląd
wymiany. Każdy przeskok zwiększa `hops`; operacja rezerwuje miejsce na raport w limicie 256.
Raport wątek → wątek używa w domu odbiorcy trwałego potwierdzenia wiadomości
o kluczu obejmującym partnera i zakończoną turę; potwierdzenie jest przypisane
do wątku odbiorcy. `spawn` oraz kolejne wiadomości przyjęte jako steer do tej
samej tury mogą mieć osobne raporty transportowe, ale tworzą jedno wejście
z wynikiem dla tego odbiorcy. Zapis potwierdzenia i wejścia jest transakcyjny;
ponowienie i restart domu odbiorcy nie odtwarzają wyniku. Inna tura lub inny
wątek odbiorcy zachowuje osobny raport. Raporty botów pozostają per wywołanie.
Dom sprawdza właściciela, odbiorcę i turę oczekującego wywołania. Wysyła tytuł i treść
wyniku, gdy wejścia tury należą do tej samej rozmowy. Dla zdalnego wątku sprawdza komputer
i wątek nadawcy. Dla bota sprawdza powiązanie wywołania lub wymiany z jego rozmową.
Jeśli do tury wszedł też steer z innego źródła albo brakuje dowodu pochodzenia, odbiorca dostaje
status i komunikat „The turn ended.”. Rozmowa bota zapisuje krótki event
`“‹title›” on ‹computer› finished`, tak jak lokalne powiadomienie o zakończeniu,
bez id ani koperty platformy. `bot_turns.input` zachowuje pełny raport i wynik dla
bieżącej inferencji oraz odbudowy historii harnessu.
Wynik pochodzący z rutyny wraca do ukrytego wykonania tej samej rutyny na domu bota, o ile nadal
jest włączona. Rutyna nie przenosi się na B.

Brak łącza lub capability to natychmiastowy, czytelny błąd narzędzia; przy zerwaniu otwarte
wywołania są anulowane. Nie ma outboxu wiadomości dla komputera offline. Pytanie/raport próbuje
przejść raz; niedostępność rodzica powoduje porzucenie powiadomienia (pytanie i wynik nadal są
do odczytu w domu dziecka). Raport ukończony przed obecnym połączeniem również jest porzucany,
żeby reconnect nie dostarczał zaległej pracy. Akcja już przyjęta przez dom pozostaje jego pracą;
utrata odpowiedzi nie cofa jej i nie stanowi podstawy do automatycznego powtórzenia zapisu.

Unlink atomowo usuwa lustra botów i oznacza odwołania szyny jako `detached`, raporty jako `dropped`,
a rodzica zdalnego dziecka jako odłączonego. Lokalne wątki, boty i rozmowy zostają; stare
odwołanie nie daje prawa routingu ani sterowania po ponownym parowaniu.

### Weryfikacja

`tests/integration/linked-agents.test.ts`: dwa prawdziwe gatewaye, osobne bazy, przypięte mTLS,
skryptowane workery oraz atrapy wywołań modeli botów. Obejmuje listę/stream/edycję bota z B na A,
odpowiedź na jego kartę, spawn wątku i spawn bota na workerze B (zgoda na A), pytania workera
i `ask_user` z odpowiedziami, raporty, thread→thread, thread→bot, bot↔bot i podgląd wymiany,
równoczesną rozmowę bot↔bot, ukryty powrót do rutyny, bezsekretowy katalog dostawców
i zwolnienie limitu dzieci po zamknięciu zdalnego wątku,
odmowę mieszania domów, podwyższenia permissions i forka, fallback steera, odczyt po restarcie
offline, natychmiastową odmowę bez późniejszego wykonania, porzucenie raportu offline, starszego
partnera i odłączenie relacji przy Unlink. Migracja 0051 jest w oczekiwanej liście schematu.
`tests/integration/linked-subagent-delivery.test.ts` sprawdza domyślny steer w obu
kierunkach, jawną kolejkę, bezczynny cel, niezwiązane i odłączone relacje oraz
jeden wynik po `spawn` i steerach, także przy ponowieniu po restarcie odbiorcy.
Brak testów UI; wygląd i blokady sprawdzamy ręcznie na własnych stosach.

## Konkretny protokół etapu 6

Implementacja: `apps/gateway/src/computers/routes.ts` (trasy), `lan.ts` (identyfikatory i mDNS),
`lan-transport.ts` (gniazdo multicast i wykrywanie środowiska), runtime łącza; migracja
**0052_computer_routes**; ramka `LinkFrame.routes` (9) i capability **`lan_routes`**; UI:
`RouteList`, `RouteRow`, `AddRouteDialog`, `LanDiscoveryRow` w `apps/web/src/lib/features/computers`.
`COMPUTER_LINK_PROTOCOL` zostaje 1: zmiany proto są addytywne. Nie ma przechodniości ani przenoszenia.

### Trasy

`computer_routes(owner, node_id, address, source, added_at, last_success, last_failure, latency_ms)`
zastępuje listę `computer_peers.addresses` z etapu 1 (migracja przenosi ją z zachowaniem kolejności jako
`announced`, a kolumnę usuwa). Klucz obcy z `ON DELETE CASCADE`: Unlink usuwa trasy razem z partnerem.
Źródła:

| Źródło | Skąd | UI |
|---|---|---|
| `manual` | adres wpisany przy parowaniu albo „Add route” | „Added by you” |
| `lan` | wykryty w podsieci i potwierdzony przypiętym handshake'iem | „Local network” |
| `announced` | `NodeHello.addresses` albo ramka `routes` partnera | „Announced” |

Ten sam adres ma jedno źródło; wpis ręczny zawsze staje się `manual`. Limity na źródło: 16 ręcznych,
16 ogłoszonych, 8 wykrytych (najmniej użyteczne odpadają). Łączenie próbuje tras w kolejności
**ostatniego sukcesu**; trasa, która zawiodła po swoim ostatnim sukcesie, idzie za działające, więc
martwa najlepsza trasa kosztuje jedną próbę. Sukces zapisuje czas i opóźnienie (czas przypiętego
handshake'u TLS), porażka — czas. Niezgodny pin na trasie `lan` usuwa ją (adres ma teraz inne
urządzenie); na trasie `manual` może potwierdzić zmianę tożsamości według reguł dwóch prób
opisanych powyżej; na `announced` to tylko porażka. Sam błąd autoryzacji RPC nie usuwa
trasy `lan` ani nie wymaga ponownego parowania. Settings → Linked computers pokazuje trasy partnera w tej kolejności z „Worked 3 minutes
ago · 4 ms” / „Failed … · last worked …” / „Not tried yet”, pozwala dodać trasę ręczną (HTTPS origin)
i usunąć dowolną (`ManageComputer` akcje `add_route`/`remove_route`, pole `address` 5).

Każda strona może zestawić łącze, więc porażka trasy nie oznacza problemu, dopóki łącze działa.
Gateway dzwoni do partnera tylko wtedy, gdy nie ma z nim żadnego połączenia; jeżeli partner połączył się
pierwszy, porażki tras z wcześniejszych prób zostają w bazie bez nowej próby. Dlatego `LinkedComputer`
podaje `connection_direction` (`outgoing`, `incoming`, `both`, puste bez połączenia), a `ComputerRoute.in_use`
oznacza trasę, po której działa wychodzące łącze. UI pokazuje „Connected · incoming”, trasę łącza jako
„In use · 4 ms”, a nieudaną trasę przy działającym łączu neutralnie: „Not needed while connected · failed
14 minutes ago”. Bursztynowe ostrzeżenie pojawia się tylko wtedy, gdy łącze nie działa. Sukces po
ponownym połączeniu zapisuje nowy czas, więc trasa przestaje być nieudana.

### Ogłaszanie adresów przez łącze

Komputer ogłasza adresy dostępu sieciowego: wykryte adresy swoich interfejsów (LAN, Tailscale, VPN,
publiczne) i dodane nazwy hostów ([network-access.md](network-access.md#adresy)).
Zmiana listy (nowe IP, listener wł./wył.) jest wysyłana od razu ramką `RouteAnnouncement {addresses}`
każdemu połączeniu z wynegocjowanym protokołem i capability `lan_routes`. Połączenie, które w chwili zmiany
kończyło handshake, dostaje ramkę zaraz po nim, jeżeli lista różni się od tej z hello. Odbiorca waliduje je
jak `NodeHello` (najwyżej 16 originów HTTPS) i dopisuje jako `announced`. Ogłoszony adres nie daje
zaufania: używa się go wyłącznie przez przypięty mTLS.

Hello i ramka `routes` niosą pełną listę. Ogłoszony adres, którego nowa niepusta lista nie zawiera
(np. inny port po zmianie w Settings → Network access), dostaje `computer_routes.withdrawn_at`
(migracja **0082_computer_route_withdrawn**, `ComputerRoute.withdrawn_at_ms`): jest „Old address”, próbowany
na końcu i nigdy jako ostrzeżenie. Pusta lista (listener wyłączony, zamykanie) niczego nie oznacza jako stare.
Ponowne ogłoszenie albo sukces trasy usuwa znacznik. Stary adres znika, gdy aktualna trasa zadziała po jego
wycofaniu, albo po 7 dniach. Port listenera jest zapisany w bazie i nie zmienia się przy restarcie.

### Klucz i identyfikatory

Każda para komputerów wylicza **klucz wykrywania** bez nowej wymiany i bez zapisu: statyczny ECDH
P-256 własnego klucza węzła z kluczem publicznym z przypiętego certyfikatu partnera, a potem
HKDF-SHA256 (sól: posortowane id obu węzłów, info `canopy computer link: lan discovery v1`). Klucz
nie trafia do bazy, logów ani łącza; ponowne parowanie z nowym kluczem daje nowy. Klucz węzła służy
też do podpisu TLS; separację zapewnia HKDF z osobną etykietą, a wynik jest wyłącznie kluczem HMAC
nieprzezroczystych nazw (nie szyfruje danych). Alternatywą był losowy sekret wymieniany łączem —
wymagałby przechowywania i synchronizacji, a nie działałby dla partnerów jeszcze niepołączonych
po aktualizacji.

Czas jest dzielony na okna 10 minut. Komputer X ogłasza się partnerowi Y w oknie `w` nazwami z
`HMAC-SHA256(klucz, "announce|<id X>|<w>")`: typ usługi `_<15 znaków>._tcp.local` (litera na początku,
base32, RFC 6335) i instancja `<26 znaków base32>.<typ>`, cel SRV `<instancja>.local`. Kierunek jest
częścią wejścia, więc X i Y mają różne nazwy. Każda strona liczy oczekiwane nazwy partnerów dla okien
`w-1`, `w`, `w+1` (tolerancja różnicy zegarów) i odpowiada na pytania o własne nazwy z tych okien.
Nazwy z innego okna, cudze nazwy i rekordy nieodpowiadające oczekiwanej instancji są ignorowane.

### Rekordy i prywatność

Rekordy: PTR (typ → instancja), SRV (port listenera łącza, cel `<instancja>.local`), pusty TXT, A
(adres interfejsu, przez który idzie odpowiedź). **Nie ma** nazwy aplikacji, hosta, id węzła, nazwy
komputera, wersji ani stałego typu usługi. Rozważony stały typ (np. `_canopy._tcp`) albo stały,
„ogólny” typ pozwalałby każdemu, kto zna kod, rozpoznać aplikację w sieci; ogólny typ istniejących
usług (np. `_http._tcp`) zaśmiecałby przeglądarki usług i tak samo byłby rozpoznawalny po wzorcu.
Typ i instancja zmieniają się co okno, więc obcy (kawiarnia) widzi losowo wyglądające usługi bez
możliwości śledzenia komputera między oknami. Ujawnia się tylko to, co widać i tak (adres IP/MAC),
liczba partnerów (jedno PTR na partnera) oraz to, że jakaś aplikacja używa losowych typów.

Ogłoszenie bez pytania idzie przy starcie, zmianie okna, partnerów lub sieci; pytania (PTR o
oczekiwane typy) co 60 s na każdym interfejsie LAN. Odpowiedź na to samo imię najwyżej raz na sekundę
(RFC 6762) i tylko na interfejsie w podsieci pytającego; komputer z listenerem tylko na loopbacku nie
ogłasza się (UI: „only looks for its linked computers”), ale szuka partnerów. IPv4 (224.0.0.251:5353,
`SO_REUSEADDR` obok systemowego respondera); IPv6 i adresy link-local są odroczone.

### Test połączenia i limity

Znaleziony adres musi być w podsieci któregoś z interfejsów tego komputera; inaczej jest ignorowany
(nie ma ścieżki do dowolnego hosta w internecie). Kandydat to tylko droga: gateway wykonuje **zwykły
przypięty handshake mTLS** (`discoverCertificate` z pinem partnera, TLS 1.3, certyfikat klienta) i
zapisuje trasę `lan` z czasem i opóźnieniem dopiero po zgodności pełnego odcisku certyfikatu. Nic nie
jest automatycznie zaufane; powtórzone (podsłuchane) ogłoszenie wskazujące inny adres kończy się
nieudanym handshake'iem i niczego nie zapisuje. Limity: jeden test na adres i 60 s, najwyżej 20 testów
na minutę, a trasa z sukcesem w ostatnich 10 minutach nie jest testowana ponownie. Po nowej trasie
niepołączony partner jest wybierany od razu (bez czekania na backoff). Logi nie zawierają kluczy ani
nazw.

### Ustawienie i środowisko

`computer_identity.lan_discovery` (domyślnie włączone) — przełącznik „Find linked computers on this
network” w Settings → Linked computers (`ManageComputer` `lan_discovery`). Wyłączenie zamyka gniazdo:
brak ogłoszeń, pytań i odpowiedzi, lokalne adresy LAN znikają z ogłaszanych, a trasy `lan` są usuwane.
Zamknięcie wykrywania czeka również na rozpoczęte sprawdzenia certyfikatów i zapisy tras.
Handshake zakończony po wyłączeniu wykrywania lub rozpoczęciu shutdownu nie dodaje trasy;
po zakończeniu zamknięcia wcześniejsze pakiety nie mogą już zmienić bazy.
`ComputersSnapshot` ma `lan_discovery_enabled`, `lan_discovery_state` (`active`, `off`, `unavailable`)
i `lan_discovery_note`. „Unavailable”: zajęte/niedostępne gniazdo UDP 5353 lub diagnostyczne
wyłączenie wykrywania runtime desktopu. Gateway serwerowy nigdy nie uruchamia wykrywania.
Interfejsy wirtualne
(loopback, Tailscale, WireGuard, utun, mostki Dockera/VM) nie biorą udziału w wykrywaniu. Desktop na
macOS deklaruje `NSLocalNetworkUsageDescription` ([desktop.md](desktop.md)).

### Weryfikacja

`tests/integration/lan-routes.test.ts`: dwa prawdziwe gatewaye z osobnymi bazami SQLite i
przypiętym mTLS; transport multicast zastąpiony siecią w pamięci na granicy (prawdziwe kodowanie mDNS,
adresy loopback jako „LAN”). Obejmuje trasy po parowaniu (ręczna z sukcesem, ogłoszone), wykrycie
partnera bez znanego adresu i zapis trasy `lan` z opóźnieniem po przypiętym handshake'u oraz
połączenie przez nią, brak nazwy aplikacji/hosta/id w pakietach i rotację nazw między oknami
i kierunkami, akceptację okna sąsiedniego, ignorowanie okien ±2, obcych identyfikatorów i adresów
spoza podsieci, limit jednej próby dla serii powtórzonych ogłoszeń oraz brak zapisu fałszywego
punktu końcowego, ogłoszenie nowego adresu przez łącze, kolejność i przejęcie przez następną trasę
po śmierci najlepszej, ręczne dodanie/usunięcie, wyłączone wykrywanie (cisza, usunięte trasy `lan`,
trwałe ustawienie) i Unlink. `linked-computers.test.ts` sprawdza dalej fałszywą trasę z niezgodnym
pinem. `linked-routes-status.test.ts` sprawdza łącze przychodzące przy nieudanych trasach wychodzących,
trasę „in use” i koniec porażki po ponownym połączeniu oraz zmianę portu partnera (stary adres oznaczony,
próbowany na końcu i usunięty po sukcesie nowej trasy). Test statusu tras sprawdza granice pierwszego
i podwojonego okna blokady na zegarze instancji. `linked-timeouts.test.ts` używa tego zegara po
wykryciu utraty łącza, aby sprawdzić odzyskanie go z tym samym pinem. W obu testach pomiar żywotności
łącza, próby TCP i TLS oraz zapis tras w bazie działają w czasie rzeczywistym.
`config-sync.test.ts` sprawdza, że obie strony
wskazują starszy komputer jako wymagający aktualizacji. Sieć na fizycznych urządzeniach wymaga osobnej
kontroli, w tym zgody na sieć lokalną i współistnienia z mDNSResponder na macOS.

## Konkretny protokół etapu 7

Implementacja: `computers/relay.ts`, runtime łącza, transport `remote.ts`, routing istniejących
handlerów i szyny agentów; migracja **0053_computer_relay**. Gatewaye W, P1 i P2 zachowują osobne
bazy, klucze i runtime'y. Żaden wątek ani bot nie zmienia domu. Protokół pozostaje **1**, nowe
pola są addytywne, a wszystkie trzy komputery muszą ogłaszać capability **`relay`**.

### Kierunkowe zgody i katalog

Na P1 operacja `ManageComputer {action: "share_onward", node_id: W,
share_onward_node_ids: [P2]}` zastępuje cały wybór innych bezpośrednich partnerów udostępnianych W.
Domyślnie zbiór jest pusty. Tabela `computer_relay_grants(owner, recipient, home)` jest kierunkowa;
W→P2 nie daje P2 dostępu do rzeczy W. Wybrać można tylko innych bezpośrednich partnerów P1,
z `relay`; siebie, odbiorcę, wpis pośredni i nieznany węzeł odrzucamy. Maksymalnie 32 zgody
na gateway. Wyłączenie zgody pozostaje możliwe także po downgrade partnera.

P1 wysyła pełny `RelayCatalog {revision, computers}` osobno każdemu bezpośredniemu partnerowi.
W otrzymuje P2 z rolą `home`; P2 otrzymuje W z rolą `origin` (przejrzystość: **W via P1**,
tylko do odczytu). Przy dwóch jawnych przeciwnych zgodach rola `both` zachowuje oba uprawnienia.
Katalog zawiera prawdziwe id/nazwę, wersję, stan z czasem, last seen i capabilities etapów 2–5.
Nie zawiera tras, certyfikatów, konfiguracji, kluczy ani możliwości dalszego pośrednictwa.
`revision` jest trwałym licznikiem P1. Odbiorca atomowo zastępuje wpisy pośrednika tylko nowszym
katalogiem; stara ramka z drugiego równoczesnego połączenia nie odtwarza odwołanej zgody.

Wpisy pośrednie w `computer_peers` mają `via_node_id`, `relay_role` oraz **pusty certyfikat i pin**
(wymuszone CHECK). `ComputerStore.peer/peers` zwracają wyłącznie bezpośrednich partnerów:
listener mTLS, parowanie, LAN, trasy i konfiguracja nigdy nie uznają katalogu za nowe zaufanie.
Kaskada po `via_node_id` usuwa wpisy i ich lustra przy Unlink pośrednika. Bezpośredni pin wygrywa
z wpisem pośrednim; przy kilku ofertach domu wybierany jest leksykograficznie pierwszy pośrednik
z dostępem do domu. Wpis informacyjny nie zastępuje dostępu do domu przez innego pośrednika.
Po usunięciu wybranego inna aktualna oferta może zostać przyjęta w następnym katalogu.

### Koperta, id i limit jednego pośrednika

Id rzeczy pozostaje **`<uuid>~<node16 rzeczywistego domu>`**: wątek P2 na W nie otrzymuje id P1
ani drugiego sufiksu. To rozszerzenie trasowania dotychczasowego schematu, bez zmiany jego składni.
`resolve` rozpoznaje jednoznaczny dom, a katalog wybiera P1. UI i telefon nadal odsyłają id bez
zmian. `node_id` wątku, workera, projektu i bota jest pełnym id P2. Gateway kwalifikuje odpowiedź
dopiero na W; P1 przekazuje binarny protobuf bez przepisywania id. Mieszanie domów nadal odrzucamy.

`RemoteRequest` ma nowe pola `target_node_id`, `origin_node_id`, `relay_hops`:

1. W→P1: target=P2, origin pusty, hops=0. P1 sprawdza aktywny pin W, kierunkową zgodę W→P2,
   bezpośredni pin P2, capabilities metody wszystkich uczestników i gotowe łącza.
2. P1→P2: target=P2, origin=W, hops=1. P2 przyjmuje origin tylko od przypiętego P1,
   po świeżym katalogu, który wykazał prawo W do dostępu przez P1. Handler działa lokalnie,
   w zakresie właściciela P2, z oryginalnym W jako `peerNodeId` (także dla szyny agentów).
3. Koperta hops=1 może wykonać się wyłącznie na swoim celu. Inny cel, hops>1, podrobiony origin
   na pierwszej nodze, cel równy nadawcy/pośrednikowi albo pośredni cel są odrzucane.

Metoda i cała koperta muszą być identyczne we wszystkich fragmentach jednego wywołania.
`RELAY_METHODS` to jawna lista etapów 2–5 bez `PushSharedConfig`; administracja, poświadczenia,
sekrety wątków, zarządzanie komputerami, discovery i dowolne RPC nie mają ścieżki relay.
Każda noga zachowuje limity, błędy i anulowanie etapu 2. Przerwanie wywołania na W odwołuje je
na P1 i P2. Odwołanie zgody przerywa również już otwarte subskrypcje i oczekujące odpowiedzi.

### Szyna, lustra i obecność

Spawn i wiadomości na P2 zapisują W jako źródło, z rodzicem `uuid~W16`; P1 nie tworzy aktora
ani własnego wątku. Dziecko i polityka bota pozostają w domu. P2 może zwrócić przez tę samą zgodę
**wyłącznie** `CallAgentBus` z operacją `question`/`report`; W weryfikuje istniejący call id,
aktora i cel regułami etapu 5. Wpis `origin` nie bierze udziału w agregacji rzeczy ani
rozwiązywaniu id dla zwykłych akcji. Limit 256 przeskoków agentów i limit jednego pośrednika
to odrębne ograniczenia. P2 nie może przez informacyjny wpis W listować ani sterować jego rzeczami.

Subskrypcje `WatchThreadMirror` i `WatchBotMirror` przechodzą do P2 przez P1. W zapisuje je pod
prawdziwym `origin_node_id=P2`, z dotychczasowymi kursorami i atomowym zatwierdzaniem generacji.
P1 nie odsyła W swoich kopii P2. Odczyt online korzysta z domu; offline z ostatniej generacji na W.
Obecność P2 to stan P2 widziany przez P1 **oraz** osiągalność P1 z W. Po utracie P1 UI i API
wyjaśniają „Available through P1, which is unreachable since …” w strefie właściciela. Na czas
reconnect pokazują powód ponownego łączenia. Po restarcie nie ma dostępu przez stary katalog,
dopóki nowe przypięte połączenie z P1 nie dostarczy aktualnego katalogu. Historia pozostaje czytelna.
Brak połączenia to natychmiastowa odmowa zapisów; nie powstaje kolejka na później.

### Odwołanie i zakres konfiguracji

Wyłączenie „Share onward” najpierw zatwierdza usunięcie zgody i anuluje wywołania na P1,
następnie wysyła nowsze katalogi. Online W usuwa P2, kursor, wszystkie generacje luster wątków
i botów oraz listingi; P2 usuwa informacyjny W i odłącza odwołania szyny. Jeśli pozostaje
przeciwna zgoda, wpis zostaje z węższą rolą, ale odebrane lustra i odwołania są usuwane.
Unlink P1↔P2 usuwa także zgody i aktualizuje katalog W. Lokalne dane P2 zostają nietknięte.
Już przyjętej przez dom akcji nie cofamy; po utracie odpowiedzi automatycznie
potwierdzamy jedynie idempotentny `SendMessage` z niezmienionym `client_request_id`.
Offline W poznaje odwołanie przy następnym połączeniu, przed odnowieniem dostępu do domu;
nie można natychmiast skasować bajtów na nieosiągalnym komputerze.

Wspólna konfiguracja również nie przechodzi przez relay. Obejmuje spójną grupę komputerów połączonych
bezpośrednio z włączonym Share configuration; każdy gateway publikuje jej członkom swój scalony stan
([per łącze](#udostępnianie-per-łącze)). **Konfiguracja etapu 4 nie jest przesyłana przez relay.** `shared_config` nie występuje w katalogu,
`PushSharedConfig` jest odrzucany w obu nogach, a jego pętla korzysta tylko z bezpośrednich pinów.
Samo „Share onward” nie włącza udostępniania żadnego elementu konfiguracji ani sekretu P2 do W.
Pozostaje niezależna, dotychczasowa semantyka etapu 4: element przyjęty i oznaczony jako wspólny
na P1 może być wysłany przez P1 jego **bezpośrednim** partnerom. „Share onward” nie rozszerza,
nie odwołuje ani nie zastępuje tego osobnego opt-in. Wspólne projekty zachowują istniejące reguły id.

UI: `ShareOnwardDialog` i `ShareOnwardChoice` (osobny przebieg `componentize`) używają istniejących
`Dialog`, `SettingsRow` i `Switch`. Wpisy pośrednie pokazują **via P1**, bez tras, fingerprintu,
Rename, Unlink ani dalszego udostępniania. Wpis informacyjny opisuje kierunek dostępu. Znaczek
maszyny przy rzeczy również podaje pośrednika; pasek blokady wątku korzysta z tego samego powodu co API.

### Weryfikacja i odroczenia

`tests/integration/computer-relay.test.ts`: trzy prawdziwe gatewaye, osobne bazy SQLite,
przypięte mTLS, skryptowane workery i model bota. Brak dostępu domyślnie (także surowym żądaniem),
listing via P1 i przejrzystość na P2, wzajemne jawne zgody bez pętli, odczyt/zapis/steer/zgoda,
załącznik, bot i spawn z raportem do prawdziwego źródła, granice callbacków, odmowa konfiguracji,
origin spoofing, limity hop i pętle, odwołanie trwającego wywołania i purge obu luster oraz listingu
żywego strumienia overview (spóźniona odpowiedź nie odtwarza usuniętego komputera), stary
katalog, P1 offline i restart W/P1 z czytelnym powodem i bez kolejki, capability fallback oraz Unlink.
Bezpośrednie W↔P2 po „przedstawieniu” przez P1, discovery relayed computers
i przechodnia konfiguracja przez relay są odroczone. Przenoszenie rzeczy opisuje etap 8.

## Opróżnianie gatewaya przed migracją

Podczas opróżniania gatewaya przed migracją sparowane komputery mogą ponownie
nawiązać uwierzytelnione łącze. Gateway sprawdza blokadę osobno dla każdego
wywołania bezpośredniego i przekazywanego przez pośrednika, również na już
otwartym łączu. Odrzuca nowe parowania i nowe operacje, a przyjmuje odpowiedzi
na pytania i zgody, polecenia zatrzymania pracy, rozstrzygnięcia rozpoczętych
przenosin wątków i botów oraz potwierdzenia odbioru zakresów historii.
Przyjęte wywołania pojedyncze i strumieniowe operacje wykonujące pracę wliczają
się do opróżniania. Po cofnięciu blokady to samo łącze może znów przyjmować
zwykłe operacje.

## Konsolidacja dodatkowego komputera

Status (2026-12-14, kod źródłowy). Konsolidacja SQLite pozostawia konfigurację [pul workerów](worker-pools.md), klucze Git, przydziały i historię kosztów na źródłowym gatewayu. Otwarty przydział, również zatrzymana maszyna, blokuje import. Ustaw rezerwę na 0, anuluj oczekujące żądania, odbierz wyniki i usuń workery. Jeśli Boat przechowuje wzorzec, usuń odpowiednią pulę na źródle, aby Canopy usunął też wzorzec. Po przeniesieniu skonfiguruj potrzebne pule na serwerze docelowym.

Status (2026-12-06, kod źródłowy). Przy konsolidacji SQLite pełna kopia źródłowego gatewaya zachowuje grupy botów, ich skład i historię, udostępnienia materiałów oraz zlecenia uczestników. Na serwerze docelowym właściciel może utworzyć nową grupę i wybrać jej uczestników. Zasady kontroli odpowiedzi, ustalenia, oczekujące reakcje i rozliczenia dziennego budżetu pozostają przy instalacji, która je zapisała. Osobno importowane pliki właściciela oraz wątki workspace zachowują własne reguły dostępu.

Status (2026-12-01). Konsolidacja SQLite v4 zachowuje identyfikator generacji
historii bota i potwierdzenia zakończonych żądań podsumowania. Ponowienie
tego samego żądania na komputerze docelowym nie rozpoczyna kolejnego resetu.
Podgląd konsolidacji zgłasza aktywne podsumowanie jako pracę w toku.
Opróżnianie gatewaya czeka na zakończenie operacji lub wygaśnięcie jej dzierżawy.

Status (2026-12-01). Od migracji `0245` konsolidacja przenosi również indeks
wiadomości grup i kanałów Telegrama. Obejmuje wpisy wybranego właściciela
z aktywnych tras dla subskrybowanych czatów i dozwolonych autorów.
Od migracji `0246` zachowuje też etykiety źródła i celu wiadomości we wspólnej
rozmowie bota.

Status (2026-12-01). Dwa gatewaye z SQLite mogą połączyć dane przez podpisany
eksport właściciela. Manifest identyfikuje wersję schematu SQLite i katalog
kolumn. Cel sprawdza podpis i sumę archiwum podczas odtwarzania do osobnego
pliku próbnego. Końcowy eksport i odczyt zatwierdzonych sekretów wymagają
zatrzymanego gatewaya źródłowego. Cel zatwierdza dane, mapę identyfikatorów
i potwierdzenie operacji w jednej transakcji po opróżnieniu własnego gatewaya.
Instalację z danymi w PostgreSQL przed dołączeniem
[przenieś wydaniem 0.14.0](migracja-sqlite.md#aktualizacja-instalacji-z-postgresql).

Status (2026-11-30). Od migracji `0243` konsolidacja zachowuje nazwę agenta i gałąź zapisaną w historii zaimportowanej z T3 Code. Na komputerze docelowym można odczytać taki wątek również bez skonfigurowanej instancji ACP.

Status (2026-11-29). Przy schemacie od migracji `0238` konsolidacja zachowuje źródło historii zaimportowanej z Pi lub Oh My Pi. Wątek pozostaje dostępny do odczytu również bez skonfigurowanej instancji ACP.

Status (2026-11-26): konsolidacja z migracją `0220` zachowuje oś Slacka,
tematy, kursor i zakresy historii oraz notatek Conversation. Wygasza dzierżawę
analizy ze źródła, żeby cel mógł wznowić przetwarzanie. Konsolidacja nadal
obsługuje wcześniejsze katalogi od migracji `0214`. Eksport i cel muszą mieć
ten sam obsługiwany katalog.

Status (2026-11-25): konsolidacja obsługuje schemat migracji `0216` i zachowuje stan
automatycznej obserwacji podlinkowanych PR-ów. Eksport i cel muszą mieć zgodny katalog.

Status (2026-11-24): konsolidacja wymaga migracji 0214 po obu stronach. Import zachowuje emoji
przypisane do wiadomości bota oraz zapis powiadomień o reakcji w historii tur. Jeśli
wątek zmienił worktree, import zachowuje katalog, w którym działała tura
przełączająca worktree. Historia zachowuje też powiązanie jednorazowej zgody
bota z wątkiem docelowym.
Import zachowuje kolor i zdjęcie projektu ze źródła lub celu zgodnie z decyzją przy konflikcie.
Zachowuje też zakres No project z zatwierdzonego konta konektora oraz
wiązania profili Sandbox, listę profili właściciela
i skróty polityk zapisane w historii poleceń.

Konsolidacja dołącza dane właściciela do gatewaya centralnego po trwałym wyłączeniu
źródła. Podpisany eksport domowy trafia do izolowanej bazy próbnej. Zawiera
metadane identyfikujące sekrety potrzebne do importu. Zatwierdzone wartości jadą
osobno kanałem operatora i są szyfrowane kluczem celu. Klucz źródłowy pozostaje
na komputerze źródłowym.

Import zatrzymuje gateway docelowy na czas jednej transakcji. Dla konfliktów
konfiguracji wymaga decyzji o zachowaniu wartości źródła albo celu. Wspólny
projekt zachowuje identyfikator z celu, a zależne rekordy wskazują go po imporcie.
Workery zachowują identyfikatory, hashe poświadczeń i ich stan odwołania oraz
powiązania z workspace i sesjami dostawców. Zatwierdzony import zapisuje mapę
identyfikatorów i potwierdzenie pozwalające ustalić wynik po przerwaniu połączenia.

Lustra i źródłowe kopie rzeczy przeniesionych wcześniej są pomijane. Zweryfikowane
przekierowania i odnośniki kwalifikowane zachowują odwołania do przeniesionych
wątków i botów. Gdy importowany wątek i jego zdalny rodzic są już na celu,
rodzic staje się dostępny pod lokalnym identyfikatorem bez zmiany workera
dziecka. Gateway usuwa lustra i odwołuje zaufanie do właśnie dołączonego
źródła. Poświadczenia klientów związanych z tożsamością źródła wymagają
oddzielnego przełączenia.

Konsolidacja pamięci wymaga zgodnego katalogu bazy po obu stronach i migracji
co najmniej 0194. Notatki i potwierdzenia operacji przechodzą razem z zakresem.
Od migracji 0196 eksport i import zachowują także daty utworzenia notatek.
Przy połączeniu projektów różne wpisy trafiają do wspólnej pamięci obok wpisów
docelowych. Zakres dostaje nową rewizję w bazie docelowej. Kolizja identyfikatora
notatki lub brak powiązanego zasobu wymaga rozstrzygnięcia przed importem.
Powiązanie wątku z rozmową lub rutyną zachowuje ograniczenie dostępu. Jeśli
podmiot ograniczenia nie jest częścią importu, wątek pozostaje odizolowany
od innych rozmów na celu.
Zatwierdzone nawyki przechodzą jako zwykłe notatki projektu. Ustawienia,
sugestie, dowody i stan wykonań refleksji pozostają w bazie źródłowej.

Import obejmuje historię wątków i botów, harmonogramy, workspace i załączniki
z treścią dostępną w bazie. Workspace, worktree i kopie workspace mogą przejść
tylko wraz z workerem należącym do właściciela źródła. Worker zgłasza bieżący stan
gałęzi po połączeniu z celem. Pierwotna baza zachowuje dane urządzeń, buforowane
projekcje, szkice przypisane do urządzeń i zbiorczą historię użycia. Praca w toku,
nieobsługiwane zależności, brak treści załączników lub kolizja identyfikatorów
poza obsługiwanymi konfliktami konfiguracji blokują import. Praca w toku obejmuje też
niezakończone [przeniesienie wątku](thread-transfers.md) między workerami (także ruch, który czeka na
sprzątanie) i niezamkniętą rezerwację plików ruchu natywnego; ich tabele zostają w bazie źródłowej. Procedurę operatora
opisuje [instrukcja wdrożenia](deploy.md).

## Konkretny protokół etapu 8

Implementacja: `computers/moves.ts` (koordynacja, odzyskiwanie, podgląd), `computers/move-state.ts`
(transakcje zamrożenia, eksportu, decyzji i importu), `computers/redirects.ts` (przekierowania),
`api/routed.ts` (trasowanie starych id i odmowa zapisów w trakcie), szyna agentów (`agents.ts`);
migracja **0054_computer_moves**; wewnętrzna usługa `ComputerMoveService` (`PrepareMove`,
`DecideMove`, `MoveOutcome`, `InspectMove`), ramka `LinkFrame.moved` (11), pole
`RemoteResponse.moved` (7) i capability **`move_items`**. `COMPUTER_LINK_PROTOCOL` zostaje 1 (zmiany
addytywne). UI: `PreviewMove`/`StartMove`/`GetMoves` w `canopy.ui.v1` (tylko token serwisowy BFF,
nie telefony), BFF `/api/computers/moves`, komponenty `MoveDialog`, `MovePreview`, `MoveProgress`
i pochodne w `apps/web/src/lib/features/computers`.

Podgląd bota odczytuje metadane, liczniki i nazwy połączeń bez dekodowania historii.
Inspekcja wielu rzeczy pobiera nagłówki botów oraz wątki z projektami grupowo,
z zakresem właściciela. Ostateczny eksport nadal następuje po zamrożeniu rzeczy.

### Zakres i decyzje

- **Tylko bezpośrednio połączone komputery.** Ruch przenoszenia nie przechodzi przez relay
  (`ComputerMoveService` nie jest w `RELAY_METHODS`, wpisy pośrednie nie są celem). Przenieść można
  tylko rzecz, której domem jest ten komputer; UI otwiera „Move to…” na komputerze domu (dla rzeczy
  partnera: „Open it on its own computer to move it”). Koordynuje zawsze **źródło** (obecny dom).
- **Wątek** przenosi się z całą lokalną rodziną: wątek główny i jego wątki poboczne (`side`); wątku
  pobocznego nie przenosi się osobno. Tylko wątki na workerze (`runtime = worker`).
- **Trwająca praca: odmowa, nie czekanie.** Przeniesienie jest odrzucane, gdy w rodzinie jest tura
  `queued`/`running`, pytanie lub zgoda czekająca na odpowiedź, niedostarczony steer, zadanie w tle,
  niezakończona praca szyny agentów lub raport, na który czeka inny komputer. Komunikat mówi, co
  zrobić („Wait for it to finish or stop it, then move”). Bot: tura w toku, karta czekająca na odpowiedź
  lub obserwowany wątek. Czekanie w kolejce byłoby ukrytą kolejką pracy, której projekt unika.
- **Ta sama tożsamość.** Rzecz zachowuje swój uuid. Stary id (`<uuid>` na dawnym domu,
  `<uuid>~<stary dom>` gdzie indziej) rozwiązuje się przez zamianę domu.
- **Powrót na komputer, który ma jeszcze starą kopię, nie jest obsługiwany** (cel odpowiada
  „It is already on this computer”). Wymiana laptopa jest ruchem w jedną stronę.

### Dwie fazy

Oba komputery prowadzą trwały rekord `computer_moves` (rola `source`/`target`, stan, błąd, rzeczy
do ponownego zrobienia). Jeden niezakończony ruch na rzecz (indeks częściowy).

1. **Zamrożenie (źródło, jedna transakcja).** Źródło najpierw blokuje rodzinę wątku przez
   `SELECT … FOR NO KEY UPDATE`, aby równoległy zapis wątku bocznego mógł sprawdzić klucze obce
   wskazujące rodzica. Po zablokowaniu całej rodziny wzmacnia blokady do `FOR UPDATE`.
   Przy przenoszeniu bota od razu używa `FOR UPDATE`. Sprawdza blokady przeniesienia, zapisuje
   `moved_to = <cel>`, wstrzymuje aktywne harmonogramy wątku (z zapisaniem ich stanu
   i najbliższego terminu w `frozen`) i rekord `preparing`. Triggery `BEFORE INSERT` na `turns`,
   `turn_steers` i `bot_turns` odczytują `moved_to` pod blokadą `FOR KEY SHARE`, więc czekają na
   zwolnienie `FOR UPDATE` i odrzucają nową turę zamrożonej rzeczy. Planista rutyn, przypomnień
   i obserwacji bota pomija boty z `moved_to`. API odpowiada na zapis „Moving to Laptop C. Try again in a moment.”
   Odczyty działają dalej.
2. **Przygotowanie (cel).** Źródło eksportuje pełny stan i wysyła `PrepareMove`. Cel sprawdza workspace,
   instancje dostawców, brak tej rzeczy u siebie i zapisuje ładunek w rekordzie `prepared` — nic jeszcze
   nie jest widoczne ani wykonywane. Powtórzony `PrepareMove` z tym samym id odpowiada z rekordu.
3. **Decyzja (źródło, jedna transakcja) — punkt przełączenia.** Kopia źródła dostaje `deleted_at`
   (zostaje w bazie jako kopia zapasowa, `moved_to` zabrania przywrócenia), harmonogramy są anulowane,
   relacje szyny między komputerami odłączone (jak przy Unlink), zapisany redirect i stan `committed`.
   Od tego momentu domem jest cel.
4. **Zastosowanie (cel).** `DecideMove(commit)` zapisuje decyzję (`committed`), cel odpowiada i stosuje
   ładunek: bot w jednej transakcji; wątek przez rdzeń (to samo id) i idempotentne kroki. Na końcu
   redirect do siebie i stan `done`. Źródło po potwierdzeniu decyzji przechodzi do `done`.

**Odporność na przerwanie.** Przed decyzją każda porażka (brak łącza, odmowa, przekroczony czas,
restart) cofa: źródło odmraża rzecz (przywraca harmonogramy) i zostaje w `aborting`, dopóki cel nie
potwierdzi `DecideMove(abort)`; restart źródła w `preparing` zawsze cofa. Po decyzji ruch tylko idzie
do przodu: źródło ponawia `DecideMove(commit)` co heartbeat i po każdym handshake, aż cel potwierdzi.
Cel z rekordem `prepared` pyta źródło (`MoveOutcome`) — `commit`, `abort` albo `preparing` (czekaj);
nieznany ruch oznacza `abort`. Cel z rekordem `committed` (np. po restarcie w trakcie stosowania)
wznawia stosowanie tej samej paczki. Istniejący wątek musi pochodzić z tego przeniesienia.
Dlatego nigdy nie ma dwóch domów: przed decyzją cel nic nie pokazuje ani nie wykonuje, po decyzji
źródło jest przekierowaniem. Między decyzją a zastosowaniem dom jest przesądzony (cel), a cel kończy
zastosowanie przy pierwszej okazji.

**Unlink w trakcie.** Nierozstrzygnięty ruch jest cofany. Decyzja, której cel nie potwierdził, zostaje
cofnięta na źródle (rzecz wraca, redirect znika); cel odrzuca nierozstrzygnięty ładunek, a już
rozstrzygnięty stosuje. W rzadkim przypadku, gdy cel zastosował ruch, ale potwierdzenie zginęło,
oba komputery mają kopię — po Unlink nic już ich nie łączy.

### Co przechodzi

- **Wątek:** ostatni snapshot osi czasu każdego wątku rodziny (itemy, tury, komunikaty, steery,
  dostarczenia szyny; bez sekretów, harmonogramów i oczekujących interakcji), wiersz z ustawieniami
  (dostawca, instancja, model, effort, uprawnienia, instrukcje, tytuł, data utworzenia, archiwizacja),
  aktywne/wstrzymane harmonogramy wątku, załączniki z bajtami i miniaturami oraz bloby transkryptu.
  Limit 40 MiB plików na ruch (pod limitem wiadomości łącza 48 MiB); większy wątek jest odrzucany
  z komunikatem. Cel zapisuje historię w `computer_moved_threads`; snapshot UI (i lustra innych
  komputerów) pokazuje ją przed nowymi turami. Id rzeczy dawnego domu w historii dostają jego sufiks
  (prowadzą tam albo dalej przez redirect), id przeniesionych wątków, ich tur i plików są lokalne.
  Anulowana tura-zastępczy rezerwuje numery historii, więc nowe tury idą dalej; `last_seq` kontynuuje
  numerację, a komunikat osi czasu „Moved from Laptop A to Laptop C” oznacza miejsce przeniesienia.
- **Kontynuacja natywna:** gdy obie strony ogłaszają `move_native_sessions_v1`, a rodzina to Claude lub Codex
  z sesją w jednym folderze, źródło przed `PrepareMove` przenosi sesję i pliki przez `TransferMoveFiles`
  do nowego worktree celu, a `MovePrepare.native` każe celowi wznowić tę samą sesję
  ([thread-transfers.md](thread-transfers.md#połączone-komputery)). Podgląd zapowiada ten tryb przed
  potwierdzeniem; jego błąd kończy ruch z powodem, a pliki na celu idą za decyzją ruchu.
- **Kontynuacja:** sesja CLI i pliki zostają na starej maszynie. Cel tworzy wątek w wybranym przez
  użytkownika workspace (domyślnie workspace tego samego, wspólnego projektu), a nowa sesja workera
  dostaje w instrukcjach **notatkę przekazania**: skąd i dokąd, stara i nowa ścieżka, pierwotne zadanie
  i wyciąg z ostatnich 30 wiadomości (oznaczony jako niepełny, do 16 000 znaków). Notatka jest
  deterministyczna (bez wywołania modelu), jak fallback handoffu botów. Model, którego nie ma na celu,
  zastępuje domyślny model instancji.
- **Archiwum:** cel tworzy całą rodzinę, a dopiero potem przywraca stan archiwum każdego wiersza z jego
  pierwotnym czasem i powodem (wątku bocznego nie da się utworzyć pod zarchiwizowanym rodzicem). Wątek boczny
  zamknięty razem z głównym (`archived_by = 'cascade'`) zachowuje to powiązanie, więc przywrócenie głównego
  przywraca go także na celu; zarchiwizowany osobno zostaje w archiwum. Powód i wątek, który zamknął wiersz,
  pochodzą z migawki historii (`archivedBy`, `archivedByThreadId`), którą wysyłają także starsze wersje;
  `cascade` cel przyjmuje tylko dla wątku bocznego zamkniętego przez rodzica, a brak powodu daje `user`.
  Błąd zostawia ruch zatwierdzony, więc odtwarzanie ponawia ten krok.
- **Bot:** prywatna rozmowa z zakończonymi turami, wiadomościami (z nowymi numerami `seq` i odpowiednim
  znacznikiem przeczytania), wywołaniami narzędzi, rozstrzygniętymi kartami, notatkami przekazania,
  rutynami, wyzwalaczami zdarzeń (przychodzą wyłączone) i przypomnieniami. Cel sprawdza powiązania tych
  rekordów oraz plików i szkicu z przenoszonym botem, także odwołanie kontynuacji do jej zaparkowanej
  karty (`resume_approval_id`, odtwarzane po wstawieniu kart). Bot z wyzwalaczami przenosi się tylko na
  komputer z capability **`move_bot_triggers_v1`**. Przeniesienie procedur bota i zachowanych rewizji wymaga **`move_bot_skills_v1`** po stronie celu. Starszy cel odmawia przed decyzją. Rozmowy
  komunikatorów zostają u źródła. Cel wybiera własnego workera i uprawnienia dla nowych
  działań bota. Zachowuje wymóg każdorazowej zgody oraz tryby `read_only` i `ask` dla tworzonych
  wątków. Pozostałe ustawienia uprawnień dostają lokalne wartości `safe` i `user_default`.
- **Nie przechodzi (lista „To do again” w podglądzie):** konta connectorów i serwery MCP (są per komputer;
  bot na celu pokazuje „Moved from Laptop A — connect these again: …”, dopóki ich nie podłączysz),
  sekrety wątku (wpisuje się je ponownie, gdy agent poprosi), otwarty cel (`/goal` ustawia się ponownie),
  powiązanie z rodzicem na innym komputerze.
- **Sekrety:** ruch nie przenosi żadnej wartości sekretu. Klucze instancji dostawców przechodzą tylko
  przez wspólną konfigurację etapu 4 (ponownie szyfrowane kluczem odbiorcy). Instancja dostawcy
  wymagana przez wątek lub bota musi istnieć na celu („Share its provider instance … first”).

Przed przyjęciem paczki i przy wznawianiu zapisanej migracji cel oblicza SHA-256 treści plików,
miniatur, blobów i zapisanych specyfikacji wizualizacji. Porównuje także długość pliku z jego metadanymi.
Deduplikacja w globalnej tabeli blobów następuje po sprawdzeniu bajtów. Zweryfikowany zapis może
naprawić stare błędne dane pod tym samym kluczem. Eksport blobów wątku wymaga potwierdzonego
powiązania `thread_blobs.verified`, a import tworzy lub potwierdza takie powiązanie na celu.
Jeżeli stary dom zachował tylko metadane miniatury, plik przechodzi bez miniatury. Tekst rozmowy
i szkicu bota pozostaje dostępny także po wygaśnięciu pliku na źródle. Odnośniki do załączników
na nowym domu powstają dla plików potwierdzonych w paczce.

### Harmonogramy i rutyny przy przełączeniu

Rutyna lub przypomnienie wykonuje się dokładnie w jednym domu: przed zamrożeniem źródło je uruchamia
(zapisując `next_run_at`/`delivered`), od zamrożenia nie uruchamia nic (zapytania planisty pomijają
`moved_to`, trigger odrzuca turę), a eksport zabiera stan z chwili zamrożenia. Termin, który minął w
trakcie ruchu, wykonuje cel raz po zastosowaniu (jak po przestoju). Harmonogramy wątku: zamrożenie
wstrzymuje je, eksport zabiera pierwotny status i termin, decyzja anuluje je na źródle, cel tworzy je
u siebie (polityka zaległych uruchomień jak zwykle); cofnięcie przywraca pierwotny stan.

### Przekierowania

`computer_redirects` przechowuje przejście z poprzedniego do nowego domu dla właściciela,
rodzaju (`thread` albo `bot`) i id rzeczy. Pole `basis` wskazuje źródło wiedzy.
`local_move` wynika z własnej decyzji źródła lub zastosowania ruchu na celu. `former_home`
oznacza potwierdzenie od uwierzytelnionego, bezpośredniego partnera dotyczące rzeczy, którą oddał.
Dawny dom ogłasza własne przeniesienia po decyzji i przy kolejnym handshake (do 2000 wpisów).
Odpowiedź `RemoteResponse.moved` na zwykłe wywołanie może również potwierdzić przejście dla
dokładnie wskazanego rodzaju, id i poprzedniego domu. Przy ruchu przez pośrednika użytkownik
dostaje informację o przeniesieniu. Zapis przekierowania wymaga potwierdzenia dawnego domu.

Migracja 0182 odtwarza wpisy po obu stronach z lokalnego dziennika decyzji oraz przynależności
wątków pobocznych do rodziny. Pozostali partnerzy uzyskują potwierdzenie z dawnego domu przy
połączeniu albo przy otwarciu rzeczy przez stare id. Dotychczasowe parowania, poświadczenia
partnerów i przyznane uprawnienia działają po aktualizacji.

- **UI i telefon:** gateway rozpoznaje pola żądania wskazujące wątek lub bota. Id żądania
  sekretu, konta, pracownika i subskrypcji zachowują własny zakres. Po potwierdzeniu „moved”
  gateway ponawia wywołanie raz u nowego domu. Wątek otwarty starym linkiem przełącza się na nowe id
  z komunikatem „Moved to Laptop C”. Dom niepołączony z tym komputerem: „Moved to Laptop C, which isn't
  linked to this computer”. Otwieranie wizualizacji i stronicowanie historii przez stary odnośnik
  korzystają z tego samego potwierdzenia dla wątku. Nowy dom nadaje własny kursor synchronizacji.
- **Lustra:** dawny dom publikuje tombstone (wątek usunięty), nowy dom — wątek z pełną historią, więc
  trzeci komputer pokazuje go raz, z nowym właścicielem. `WatchThreadMirror` z dawnym checkpointem
  i `AckThreadRange` należą do subskrypcji dawnego domu i nie podlegają przekierowaniu pojedynczego
  wątku. Dzięki temu wznowienie dostaje tombstone, a ACK partii wysłanej przed przeniesieniem kończy
  się w tej samej subskrypcji; nadal sprawdza partnera, id subskrypcji i dokładny kursor.
- **Szyna agentów:** wysyłka do wskazanego wątku lub bota oraz odczyt przeniesionego wątku mogą
  podążyć za potwierdzonym przekierowaniem. Wpisy zakończonych wywołań służą nawigacji. Nowy dom
  dostaje uprawnienia do raportu z nowej wysyłki skierowanej do niego. Kontrola rodzic–dziecko
  między komputerami kończy się przy przeniesieniu.

### Bezpieczeństwo, audyt, UI

Wyłącznie właściciel: zapytania są ograniczone do jego `owner_user_id` (cudzy bot: „Bot not found”).
Odmowa przeniesienia nie odczytuje nazwy cudzego bota ani tytułu cudzego wątku; odpowiedź
`StartMove` i późniejsza historia `GetMoves` mają dla nich pusty tytuł.
Metody UI wymagają tokenu serwisowego BFF, a strona łącza przyjmuje ruch tylko od przypiętego,
bezpośredniego partnera; decyzję o ruchu może podjąć wyłącznie komputer, który go przygotował. Obie
strony zapisują `audit_log` (`computer.move.<kind>.sent` / `.received` / `.restored`).

UI: „Move to…” w menu wątku (sidebar i nagłówek, tylko własne wątki główne) i bota (lista i rozmowa),
„Move everything here” przy partnerze w Settings → Linked computers. Okno: wybór komputera (opcje bez
`move_items` lub niedostępne są wyłączone z powodem), workspace na celu dla każdego projektu, podgląd
(co przechodzi, co zrobić ponownie, dlaczego coś nie może przejść; przy „everything” także elementy
wspólne i lokalne), postęp i wynik („Open on Laptop C”). Ruchy działają w tle; zamknięcie okna ich nie
przerywa. Kontrolki wyłącznie z zestawu (`Dialog`, `Field`, `Select`, `Badge`, `Alert`, `Button`).

### Weryfikacja

`tests/integration/computer-moves.test.ts`: trzy prawdziwe gatewaye (A — stary laptop, C — nowy, B —
trzeci komputer z lustrami obu), osobne bazy SQLite, przypięte mTLS, skryptowane workery i model
botów. Obejmuje: przeniesienie wątku z historią, załącznikiem i harmonogramem (redirect na A, zapis
przez stary id trafia do C, lustro i lista B pokazują nowego właściciela, kontynuację na workerze C w
nowym katalogu z notatką przekazania i numeracją tur po historii, audyt po obu stronach), wiadomość
szyny agentów z B na stary id (także leniwie, bez wcześniejszego redirectu); przeniesienie bota
z rozmową, rutyną i przypomnieniem zaległymi w trakcie (dokładnie jedno wykonanie, na C; A nic nie
uruchamia ani w trakcie, ani po), flagę ponownego podłączenia konta, stare id bota z A i B oraz
wiadomość szyny do bota; odmowę przy trwającej turze; przerwania przed decyzją (zniknięcie celu po
zamrożeniu, restart źródła po przygotowaniu, restart celu w trakcie przygotowania) i po niej (restart
źródła po decyzji, restart celu przed zastosowaniem przy zerwanym łączu) — zawsze dokładnie jeden dom;
idempotentne powtórzenia `PrepareMove`/`DecideMove`; odmowę cudzej rzeczy, nieznanego komputera
i rzeczy innego komputera; „Move everything” z listą elementów lokalnych.

`apps/gateway/test/move-content.test.ts` obejmuje pliki,
prywatny graf bota i odczyt paczek starszej wersji. `apps/gateway/test/computer-link-grants.test.ts`
sprawdza wysyłkę do bezpośredniego domu prośby o sekret i odwołanie zgody przy pobieraniu
zakolejkowanych fragmentów konfiguracji.

Odroczone: przenoszenie przez pośrednika, przeniesienie z powrotem na komputer ze starą kopią,
przenoszenie samych sekretów wątku, wątki bez workera, przeniesienie zainicjowane z UI innego
komputera niż dom, strumieniowanie ładunku ponad 40 MiB plików i fork z tury sprzed przeniesienia.

## Konkretny protokół: wspólna konfiguracja

Zastępuje opt-in etapu 4. Połączone komputery mają **jedną wspólną wersję konfiguracji konta**,
a każdy gateway nadal działa samodzielnie na własnej bazie. Implementacja:
`apps/gateway/src/config-sync/` (rekordy, zegar, scalanie, materializacja w tabelach domeny),
runtime łącza, `api/routed.ts` (tłumaczenie id i edycja ustawień workerów), wewnętrzna usługa
`ConfigSyncService` w `canopy.link.v1`, capability **`config_sync`**.
Stos PR-ów: `feat/linked-shared-config-N` ([etapy](#etapy-wspólnej-konfiguracji)).

### Zakres i decyzje

- **Domyślnie wspólne.** Wspólna jest każda konfiguracja konta. Lokalne zostaje tylko to, co opisuje
  komputer albo workera (inny system, inne ścieżki, inne logowania) albo przeglądarkę.
- **Dwie klasy rekordów w jednym strumieniu.** Rekord **wspólny** zapisuje każdy komputer.
  Rekord **workera** zapisuje wyłącznie dom workera; partnerzy trzymają jego kopię tylko do odczytu.
- **Wartości zostają w tabelach domeny** (`provider_instances`, `user_settings`, `proxies`, …).
  Rekord niesie wersje pól, a każdy zapis UI i każde przyjęcie zmiany partnera aktualizuje oba
  miejsca w jednej transakcji. Odbiorca stosuje zmianę przez własne walidatory i handlery,
  z wersją nadawcy. Nigdy nie wybija nowej wersji dla cudzej zmiany.
- **Bez kolejkowania.** Wspólny rekord zmienia się lokalnie zawsze, także offline; partnerzy
  nadrabiają po połączeniu. To stan, nie praca do wykonania. Ustawienia workera i rzeczy
  wykonawcze wymagają osiągalnego domu.
- **Zbieżność w grupie.** Konfiguracja obejmuje każdy komputer osiągalny łańcuchem bezpośrednich
  łącz z włączonym Share configuration ([per łącze](#udostępnianie-per-łącze)). Nie przechodzi przez
  relay etapu 7. „Share onward” nadal dotyczy tylko wątków, botów i luster.
- **Usuwanie jest wspólne**, z przywracaniem z historii przez 90 dni ([usuwanie](#usuwanie)).
- **Boty i harmonogramy mają jeden dom** i są edytowane zdalnie, bez replikowanej kopii.
- **Preferencje przeglądarki** („This device”, skróty klawiszowe) zostają na urządzeniu.
- **Wyścig odświeżania OAuth** jest akceptowany: przegrany komputer chwilowo pokazuje „needs reconnect”,
  aż dostanie nowsze poświadczenia od partnera ([sekrety](#sekrety)).

### Inwentarz

| Dane | Źródło | Zakres | Powód |
|---|---|---|---|
| bieżący schemat, palety Light/Dark, szerokość czatu | preferencje klienta | urządzenie | lokalny wygląd |
| dawne wartości domyślne wyglądu | `user_settings.appearance` | wspólne | zgodność ze starszymi klientami i pierwszy import |
| szerokość i zwinięcie sidebara, filtr, grupowanie, kolejność projektów, sekcja Working, tryb sortowania wątków, zwinięty panel wątku, rozwinięcie archiwum wątków/botów | preferencje urządzenia (web/desktop: profil przeglądarki, mobile: SecureStore) | urządzenie | stan konkretnego widoku; stare pola konta służą tylko jednorazowej inicjalizacji |
| kolejność włączonych modułów Threads i Bots | `user_settings.settings.modules.enabled` | wspólne | jedna lista wersjonowana w całości |
| ogólne (potwierdzenia), kompozytor (Enter w trakcie tury) | `user_settings.general`, `.composer` | wspólne | nawyki użytkownika |
| domyślne ustawienia wątku | `user_settings.thread_defaults` | wspólne poza `workspace_id`, wyborem konfigurowalnego agenta ACP i jego modelem | lokalny workspace i agent ACP należą do konkretnego komputera |
| generowanie tekstu, strefa czasowa | `user_settings.text_generation`, `.timezone` | wspólne | jedno konto, jedna osoba |
| sidebar: przypięte wątki i boty | `user_settings.sidebar` | wspólne | id jako globalne odwołania |
| ręczna kolejność wątków | `threads.sidebar_order_key` | właściciel, dom wątku | jeden klucz na wątek; przyrostowe metadane dla innych urządzeń, edycja w domu |
| domyślna częstotliwość sprawdzania CLI | `user_settings.cli_updates` | wspólne | wartość domyślna konta |
| nadpisanie częstotliwości CLI na workerze | `worker_configs.config` | worker | ustawienie maszyny |
| limity załączników, adres gatewaya dla workerów | `user_settings` | komputer | konfiguracja tego gatewaya |
| instancja: nazwa, rodzaj, endpoint, proxy, kolor, argumenty, własne logowanie (wybór), `all_workers` | `provider_instances` | wspólne | definicja dostępu |
| instancja: klucz API, zmienne sekretne | `provider_instances` → `secrets` | wspólne, sekret | ponownie szyfrowane u odbiorcy |
| instancja: modele (ulubione, ukryte, pokazane, własne) | `provider_instances` | wspólne | wybór użytkownika |
| instancja: ścieżka CLI, katalog domowy i izolowany | `provider_instances.runtime` | komputer | inny system plików |
| instancja na workerze: włączenie, nadpisania (także klucz) | `provider_instance_workers` | worker | ustawienie maszyny; klucz workera nie opuszcza domu |
| proxy: nazwa, rodzaj, adres, opcje Codexa, sekret | `proxies` → `secrets` | wspólne, sekret | wskazywane przez instancje |
| projekt: nazwa, kolor, rodzaj, archiwizacja, tożsamość origin | `projects`, `project_workspaces.git_origin` | wspólne | jeden projekt na wszystkich komputerach |
| ustawienia projektu | `project_settings` | taki sam zakres jak domyślne ustawienia wątku | workspace i wybór ACP pozostają lokalne |
| workspace, worktree, katalogi | `project_workspaces`, `worktrees` | worker | katalog na jednej maszynie |
| polityka worktree konta i projektu | `worktree_settings` bez workera | wspólne bez `location` | lokalizacja jest ścieżką komputera |
| ustawienia worktree workera | `worktree_settings` z workerem | worker | ustawienie maszyny |
| instrukcje, skille, pluginy, marketplace'y i ich wersje | `instruction_documents*`, `agent_skills*`, `agent_plugins*`, `agent_marketplaces` | wspólne | biblioteka konta; selektory wskazują workery po uuid |
| tagi workera | `worker_environments.manual_tags` | worker | opis maszyny |
| raport środowiska, tagi automatyczne, podglądy | `worker_environments`, `*_previews` | worker / lokalne | stan wykonania |
| konto connectora: typ, nazwa, adres, transport, `all_bots`, katalog narzędzi | `connector_accounts` | wspólne | jedno konto zewnętrzne |
| poświadczenia connectora, nagłówki, aplikacje OAuth | `connector_accounts.credentials`, `connector_oauth_apps` | wspólne, sekret | ponownie szyfrowane u odbiorcy |
| stan konta connectora, diagnoza `error`, ostatnie użycie, przestrzeń nazw | `connector_accounts` | komputer | wynik użycia na tym komputerze |
| dostęp connectora dla projektu | `connector_accounts.all_projects`, `connector_project_grants` | wspólne | jedno pole konfiguracji z globalnymi id projektów |
| dostęp connectora w No project | `connector_accounts.no_project` | wspólne | osobne pole konfiguracji konta |
| dostęp connectora dla bota, granty | `connector_bot_grants` | dom bota | część bota |
| stan OAuth, wykonania, audyt connectorów | `connector_oauth_states`, `connector_executions`, `connector_audit` | lokalne | stan wykonania |
| boty, rutyny, przypomnienia | `bots`, `bot_routines`, `bot_wakeups` | dom | rzeczy wykonawcze |
| harmonogramy i ich uruchomienia | `schedules`, `schedule_runs` | dom | rzeczy wykonawcze |
| sekrety wątków | `thread_secrets` | dom wątku | brak replikacji; zapis i revoke przez bezpośrednie RPC do domu |
| worker: nazwa, połączenie, konfiguracja wysyłana do workera | `workers`, `worker_connections`, `worker_configs` | worker | składane przez dom |
| enrollment, klucze i hosty SSH, dostęp sieciowy | `worker_enrollments`, `worker_ssh_*`, `network_access` | komputer | sieć i zaufanie tej maszyny |
| łącza, trasy, lustra, ruchy | `computer_*` | komputer | stan łącza |
| telefony, klienty desktopu, aktualizacje desktopu | `mobile_*`, `desktop_*` | komputer | parowanie z tym gatewayem |
| właściciel | `users` | komputer | lokalny uuid; rekordy go nie zawierają |
| preferencje „This device”, skróty klawiszowe | localStorage | urządzenie | wybór urządzenia |
| ustawienia powłoki desktopu | pliki Electron | komputer | aplikacja na tej maszynie |

Przed tą zmianą 0050 udostępniał tylko oznaczone elementy: definicję instancji (bez proxy i `all_workers`),
listy modeli, wygląd, domyślne ustawienia wątku, strefę, generowanie tekstu oraz tożsamość i nazwę projektu.
Nie obejmował proxy, ustawień ogólnych, kompozytora, sidebara, CLI, ustawień projektu, polityki worktree,
środowiska agentów ani connectorów. Zmiana nazwy nieoznaczonej instancji zostawała więc lokalna.

### Rekord, klucze i id

`config_items(owner_user_id, kind, global_id, local_id, home_node_id, identity, fields, deleted, revision)`
opisuje jeden element. `kind` to rodzaj (`settings`, `instance`, `proxy`, `project`, `project_settings`,
`worktree_policy`, `instruction`, `skill`, `plugin`, `marketplace`, `connector`, `oauth_app`, `worker`).
`home_node_id` jest puste dla rekordu wspólnego, a dla rekordu workera wskazuje jego dom.
`fields` to mapa pole → `{value, hlc, prev, edited?, seen?}`. Wartość sekretu zastępuje losowy token.
`identity` to znormalizowany klucz scalania ([bootstrap](#bootstrap-i-scalanie-tożsamości)).

**Id są ujednolicone, a mapowane tylko po scaleniu.** Element utworzony po połączeniu ma to samo id
wszędzie: uuid albo, dla instancji, `harness:slug`. Odbiorca tworzy wiersz z tym id. Gdy scalenie łączy dwa
istniejące elementy, oba lokalne wiersze zostają. Kanoniczne id to mniejsze z dwóch, a drugie trafia do
`config_aliases(owner_user_id, kind, alias_id, global_id)`. Nie przepisujemy więc wątków, botów ani
harmonogramów, które wskazują lokalny wiersz.

Ładunek nigdy nie zawiera lokalnych id. Odwołania do innych elementów (proxy instancji, instancja w domyślnych
ustawieniach, konto credentiali źródła skilla, przypięte wątki) są globalnymi kluczami. Odwołanie do rzeczy
z domem ma postać `uuid@node`. Odbiorca rozwiązuje je przez aliasy do swoich id.

**Kolizja sluga instancji.** Dwa elementy utworzone osobno z tym samym `harness:slug` (żadne pole nie ma
wspólnej wersji, tożsamości różne albo inny klucz) zostają osobne. Późniejszy z nich (najmniejszy HLC jego pól)
dostaje globalne id `harness:slug-<8 znaków węzła autora>`; każdy komputer liczy to samo z tych samych dwóch
rekordów. Komputer autora przenosi swój rekord pod nowe id (lokalny wiersz i wątki zostają), a element,
który przychodzi, dostaje lokalny slug `slug-2`, gdy `slug` jest zajęty. `config_items.local_id` trzyma lokalne
id; `config_aliases` służy tylko scaleniom tożsamości. Wbudowane `native` i instancje bez tożsamości
(native bez własnego logowania) nie kolidują: scalają się per pole.

`api/routed.ts` tłumaczy pola konfiguracji w wywołaniach do partnera (`provider_profile_id`, `proxy_id`,
`project_id`, id kont connectorów i skilli) przez aliasy, jak dziś kwalifikuje id wątków.
Bez aliasu tłumaczenie jest tożsamościowe. Od etapu 2 dotyczy id instancji: pola `provider_profile_id`,
`profile_id` i `provider_instance` obok pola `provider` (`api/routed-config.ts`, `config-sync/aliases.ts`).
Wywołujący zamienia swoje id na globalne, dom na własne, a odpowiedź wraca tą samą drogą. Trasowane metody
przenoszą także `proxy_id`: wspólne proxy jest tłumaczone przez globalne id i aliasy, a dom sprawdza
właściciela. Proxy `worker_scoped` nie jest odwołaniem wspólnym: nie opuszcza domu, nawet jako id w odpowiedzi.
Odwołania do instancji w ustawieniach konta (`threadDefaults.providerProfileId`, `textGeneration.profileId`)
rekord trzyma jako globalne id. `CreateThread` z instancją, której dom nie ma, kończy się komunikatem
„This instance isn't on “Laptop B”. Choose one of its instances.”

### Wersje: HLC per pole

Każda zmiana pola dostaje **hybrydowy zegar logiczny** `wall_ms.counter.node`: maksimum czasu ściany
i ostatnio widzianego HLC, licznik dla równych milisekund, id węzła jako ostateczny remis. Porządek jest
całkowity i ten sam na każdym komputerze. Pola mają granulację wartości, którą użytkownik zmienia jednym
ruchem: liść ustawień, nazwa instancji, cała lista ulubionych, zmienna po nazwie, nadpisanie selektora
po uuid workera. Zmiana dwóch różnych pól jednego elementu nigdy nie jest konfliktem.

`edited` odróżnia zmianę użytkownika od nietkniętej wartości domyślnej. Jawna zmiana wygrywa
z taką wartością niezależnie od HLC. Powrót użytkownika do pustej lub domyślnej wartości jest
zwykłą edycją (`edited=true`), a nie ponowną inicjalizacją. Znacznik jest częścią wersji pola,
zachowywaną w `config_items.fields` i przesyłaną addytywnym `ConfigField.edited`.

`prev` to HLC poprzedniej wartości. Dla ustawień konta, instancji i proxy pole `seen` zachowuje
ostatnią zaobserwowaną wersję każdego autora tego pola. Samo porównanie czasów nie dowodzi,
że drugi komputer widział naszą edycję: jego późniejszy bootstrap mógł powstać niezależnie.
Zmiana następcza zawiera naszą wersję w `prev` lub `seen`. Dwie różne jawne wartości bez
takiej zależności pozostają lokalnie bez zmian, z notką wymagającą wyboru. Nie wybiera domu,
komputera zapraszającego ani nowszego łącza. HLC porządkuje równoważne wersje i pozostałe rodzaje rekordów:

- `prev ≥` lokalny HLC: zmiana następcza; stosuje ją bez śladu;
- przychodzący HLC wyższy, ale `prev` niższy: zmiana współbieżna; stosuje ją, a lokalną wartość
  zapisuje w historii;
- przychodzący HLC niższy: wygrywa lokalna; przychodząca wartość trafia do historii.

Druga strona dochodzi do tego samego wyniku, gdy dostanie naszą wartość. Zegar partnera wyprzedzający nasz
o ponad 5 min nie blokuje scalania. Settings → Linked computers pokazuje wtedy „Clock is 12 min ahead”.

### Propagacja i nadrabianie

`config_clock(owner_user_id, epoch, revision)` nadaje lokalną rewizję przy każdej zmianie rekordu:
własnej, przyjętej od partnera i scaleniu. Licznik wiersza porządkuje commity jak `computer_thread_clock`.
Kursor partnera ma postać `<epoka>:<rewizja>`. `config_peer_cursors` ma kaskadę do `computer_peers`.

`ConfigSyncService.WatchConfig(ConfigCursor)` jest wewnętrzną metodą transportu `RemoteRequest`/`RemoteResponse`
po przypiętym mTLS, tylko przy capability obu stron i aktywnym partnerze. Każda strona subskrybuje
partnera od swojego kursora. Dom wysyła rekordy z rewizją powyżej kursora w partiach z `checkpoint`.
Potem utrzymuje strumień i wysyła zmiany na żywo (powiadomienie po commicie, najpóźniej co 250 ms).
Brak kursora, inna epoka albo kursor z przyszłości oznaczają pełne wysłanie wszystkich rekordów.

Scalanie zwykłych wersji jest idempotentne; nierozstrzygnięte wybory zachowują obie wersje lokalnie.
Po jawnym wyborze nowa wersja potwierdza wszystkich znanych autorów i dochodzi do partnerów.
Nie potrzebujemy dziennika zmian
ani naprawy luk: wystarczy stan rekordów. Ponowienie partii po awarii niczego nie psuje, a kursor zapisujemy
po zastosowaniu partii. Odbiorca przyjmujący zmianę nadaje rekordowi własną rewizję i publikuje go dalej.
Echo do nadawcy niczego nie zmienia i nie podbija rewizji, więc grupa komputerów dochodzi do jednego stanu.

### Udostępnianie per łącze

Każde łącze ma ustawienie **Share configuration** (domyślnie włączone, także dla łącz istniejących przed
migracją). Okno „Link computer” pokazuje je przed parowaniem, więc komputer służbowy można połączyć
od razu bez wspólnej konfiguracji. Łącze przenosi konfigurację tylko wtedy, gdy obie strony mają je
włączone: każda strona może je wyłączyć, a włączyć z powrotem może tylko ta, która wyłączyła.
Wartość jest w `computer_peers.share_config` (lokalny wybór) i `computer_peers.peer_share_config`
(ostatni wybór partnera). Strona przekazuje ją ramką `ConfigSharing` po każdym handshake i od razu
po zmianie. Do czasu tej wymiany żadna strona nie otwiera `WatchConfig`.
Ramka zawiera też rosnącą rewizję lokalnego wyboru, zachowywaną w bazie. Odbiorca odrzuca starszą
rewizję, aby opóźniona ramka z równoległego połączenia nie przywróciła wyłączonej zgody.
Wyłączenie przez dowolną stronę przerywa bieżące strumienie rekordów i pobieranie blobów
konfiguracji dla tego partnera. Gateway sprawdza zgodę po odczycie danych oraz przed wydaniem
kolejnego fragmentu z kolejki transportu. Ponowne włączenie udostępniania otwiera nowy strumień.

**Grupa konfiguracji** to spójna składowa grafu łącz z włączonym udostępnianiem. Każdy komputer należy
do dokładnie jednej grupy, a w grupie jest jedna wersja konfiguracji. Gateway publikuje rekordy
wyłącznie partnerom, z którymi łącze przenosi konfigurację, i tylko od nich je przyjmuje. `WatchConfig`
od innego partnera kończy się `FAILED_PRECONDITION`, zanim cokolwiek wyśle. Dlatego nic nie przechodzi
przez łącze z wyłączonym udostępnianiem, także pośrednio: W–P1 wyłączone i P1–P2 włączone daje grupy
{W} i {P1, P2}, a rekordy W nie docierają ani do P1, ani do P2. Gdy W ma też włączone łącze z P2,
wszystkie trzy komputery tworzą jedną grupę, bo istnieje ścieżka udostępniania. UI pokazuje to wprost.

Każdy komputer publikuje w grupie rekord `computer` (dom = on sam): nazwę i listę partnerów, z którymi
łącze przenosi konfigurację. Z tych rekordów każdy gateway liczy skład grupy. Rekordy `computer`
i `worker` komputera spoza grupy są usuwane jako kopie; ich dom ma oryginały.
Kursor partnera spoza grupy jest wtedy usuwany, aby ponowne połączenie grup wysłało też niezmienione
rekordy komputerów i workerów, których kopie zostały wcześniej usunięte.

**Bez osobnego „Share secrets”.** Wspólna instancja, proxy albo connector bez klucza nie działa, więc
podział dawałby połowiczną konfigurację. Sekret bez wartości po jednej stronie łamie też wersje per pole:
nowszy token z drugiej strony nadpisałby działający klucz wartością, której ten komputer nie dostał.
Potrzebna byłaby druga grupa i sekrety per komputer. Ochronę komputera służbowego daje wyłączenie
całego łącza, a sekrety i tak nie opuszczają gatewayów.

**Wyłączenie później nie usuwa danych.** Obie strony zachowują wszystkie rekordy, wartości, sekrety,
aliasy, tombstony i historię jako zwykłą konfigurację swojej nowej grupy. Od tej chwili zmiany idą osobno.
Usunięcie byłoby utratą danych, a sekrety, które już dotarły, i tak zostały wysłane. Rekordy zachowują
globalne id, więc ponowne włączenie to zwykły bootstrap: te same id scalają się per pole bez duplikatów,
a różnice z czasu rozdzielenia dają notki z Restore.

- Wyłączenie otwiera potwierdzenie „Stop sharing configuration with “Laptop B”?” z opisem „Both computers
  keep their current configuration. Later changes stay on each computer.” Gdy grupa się nie rozpada:
  „Laptop B still gets it through “Laptop C”.” Przycisk: „Stop sharing”.
- Partner pokazuje przy łączu „Laptop A stopped sharing configuration. This computer keeps its copy.”
  Przełącznik jest tam wyłączony z tym samym wyjaśnieniem.
- Settings → Linked computers pokazuje skład grupy: „Shares configuration with Laptop B and Laptop C”.

**Relay (etap 7).** Konfiguracja nigdy nie przechodzi przez pośrednika. Komputer widoczny przez
„Share onward” nie należy do grupy pośrednika i nie ma przełącznika Share configuration. „Share onward”
i Share configuration są niezależne: pierwsze dotyczy wątków, botów i luster, drugie konfiguracji.

**Aliasy i id.** Scalanie tożsamości używa wyłącznie rekordów grupy. Aliasy są lokalne i zostają po
rozdzieleniu. Po ponownym włączeniu reguła „mniejsze id” daje ten sam wynik w obu grupach, więc wcześniejsze
scalenia pozostają zgodne. Wątki, boty i workery komputera spoza grupy nadal działają przez trasę etapu 2.
Pickery pokazują dla jego workera instancje i projekty jego domu (`GetBotProviderInstances` i overview
partnera), a `routed.ts` nie tłumaczy id konfiguracji przez takie łącze. Wybór instancji spoza domu kończy
się komunikatem „This instance isn't on “Laptop B”. Choose one of its instances.” Edycja ustawień workera
(rekordy `worker`) wymaga łącza przenoszącego konfigurację.

### Konflikty i historia

Niejednoznaczne edycje ustawień konta, instancji i proxy wymagają wyboru:

- Odbiorca zachowuje swoją działającą wartość. Wersja partnera trafia do historii
  z powodem `choice`, bez zmiany efektywnej konfiguracji tego pola. Sekrety pozostają zaszyfrowane.
- Settings → Linked computers oraz notki przy elemencie pokazują **Keep this computer’s** i
  **Use the other’s**. Obie akcje zapisują jawny wybór jako nową wspólną wersję. Zwykła edycja
  tego pola również uwzględnia wszystkie otrzymane alternatywy. Notki przetrwają restart.

Pozostałe rodzaje rekordów i historia wcześniejszych wersji zachowują dotychczasowe Restore/Dismiss:

- `config_history(owner_user_id, kind, global_id, field, value, hlc, node_id, secret, superseded_at, state)`
  przechowuje każdą wartość przegraną współbieżnie. Wartość sekretu jest zaszyfrowana kluczem tego komputera.
- Przy elemencie UI pokazuje notkę: „Laptop B also changed this at 14:02.” z akcjami **Restore** i **Dismiss**.
  Restore zapisuje starą wartość jako nową zmianę, więc dochodzi do wszystkich komputerów.
- Settings → Linked computers zbiera notki w grupie „Changed on two computers”. Dismiss na jednym komputerze
  nie ukrywa notki na innych; historia jest lokalna i wygasa po 90 dniach.
- Sekret w notce widać wyłącznie jako „A different key”.
- Połączenie instancji (`kind`, `proxy`, `baseUrl`, `apiKey`) to jedna notka „Connects with” z jedną
  wartością, np. „Endpoint through a different proxy”. Restore i wybór zapisują te pola razem: samo
  `kind` albo samo `proxy` dawałoby połączenie, którego nie miał żaden komputer. Instancja `native`
  nigdy nie dostaje `proxy_id`, nawet gdy rekord nadal je wskazuje.
- Notka mówi, czyja jest zachowana wartość (`ConfigNotice.own_value`): „This computer’s value: …”
  z **Restore this computer’s**, albo „Other value: …” z **Use the other’s**. Dismiss to **Keep current**.
  Notka `merged` brzmi „Replaced when this computer linked with Laptop B.” albo „Not used when…”.
- Nieoczekiwany błąd Restore/Dismiss mówi „Could not apply this value on this computer…”. Komunikat
  o adresie, kodzie i Network access dotyczy wyłącznie parowania i łącza.

Równość dotyczy wartości efektywnych: kolejność kluczy JSON nie ma znaczenia, aliasy tego samego
proxy wskazują jedną rzecz, a sekret porównywany jest po odszyfrowanej wartości wyłącznie wewnątrz
gatewaya. Losowy token wersji i szyfrogram odbiorcy nie są różnicą konfiguracji. Jawne wartości
domyślne potwierdzenia usuwania i częstotliwości CLI odpowiadają brakowi nadpisania. Przy równoważnych
wartościach intencja i HLC rozstrzygają wersję pola; równoważność usuwa fałszywą notkę.

Odczyt notek porównuje też zachowaną wartość z bieżącym polem. Gdy znów są równoważne, oznacza
notkę jako obsłużoną, zachowując historię. Działa to również dla notek zapisanych przez starszą
wersję i po restarcie; nie wymaga migracji ani ręcznego Dismiss. Rzeczywista przegrana edycja
pozostaje dostępna przez Restore, dopóki różni się od bieżącej wartości. Usunięcie nadal ma notkę,
gdy pole zniknęło; przywrócenie po usunięciu zachowuje osobną notkę `resurrected`.

### Usuwanie

Usunięcie zapisuje **tombstone**: pole `deleted` z własnym HLC. Rekord bez ładunku pól zostaje na stałe,
bo w skali osobistej to kilka bajtów, a stary partner po powrocie nie przywróci usuniętego elementu.
Odbiorca usuwa element lokalnie tak samo jak przy usunięciu z UI. Wątki i boty, które go wskazują,
zachowują historię jak dziś.

Usunięta instancja albo proxy to jedna notka u partnerów: „Deleted on Laptop B at 14:02.” z Restore, które
przywraca wszystkie pola naraz. Komputer, który usunął element, nie pokazuje notki. Odbiorca kasuje wiersz,
nawet gdy używają go wątki; usunięte proxy zostawia instancjom ich adres i klucz bez powiązania.

Zmiana pola z HLC wyższym niż tombstone przywraca element. UI pokazuje wtedy notkę „Laptop B changed it after
it was deleted here.” z akcją usunięcia. Usunięcie wygrywa ze zmianami starszymi od niego, a każda nadpisana
wartość trafia do historii. Archiwizacja projektu jest polem, nie usunięciem: każdy komputer archiwizuje
swoje wątki projektu, jak przy lokalnej archiwizacji.

### Sekrety

Pole sekretu w rekordzie to losowy token. Wartość każdej wersji pola leży w `config_secrets`
(klucz: pole i HLC wersji), zaszyfrowana kluczem tego komputera, także dla rodzajów, których komputer
nie zna, aby mógł je przekazać dalej. `ConfigField.secret` niesie wartość tylko w strumieniu łącza: dla
bieżących wersji rekordów z partii, czyli zmienionych od kursora partnera albo przy pełnym wysłaniu.
Nadawca odszyfrowuje ją swoim `CANOPY_SECRETS_KEY` tylko na czas tej partii. Odbiorca szyfruje ją od razu
własnym kluczem w tej samej transakcji co rekord. Wiersz `secrets` domeny powstaje przy materializacji
(`config_secrets.secret_id`), więc lokalna zmiana klucza to nowa wersja, a przyjęta wartość już nie.
Wygrywająca wersja bez wartości (np. utracona u nadawcy) zostawia rekord ze stanem
„A key is missing on this computer” i bez materializacji.
Wartość nie trafia do historii partnera, logów, audytu, BFF, przeglądarki, modeli ani payloadów błędów.
Przegrana wartość sekretu jest w `config_history.ciphertext` (klucz tego komputera); Restore zapisuje ją
jako nową wersję z tym samym tokenem.
Na workery trafia wyłącznie w `WorkerConfig` workerów, które jej używają na danym komputerze.
Klucz nadpisania instancji na workerze należy do rekordu workera i nie opuszcza domu.

Tokeny connectorów OAuth odświeża komputer, który ich potrzebuje. Nowe tokeny są zwykłą zmianą pola,
więc szybko dochodzą do partnerów. Gdy dostawca unieważni stary refresh token po równoległym odświeżeniu,
przegrany komputer oznacza konto „needs reconnect”. Nowsza wersja poświadczeń od partnera zdejmuje ten stan.

### Bootstrap i scalanie tożsamości

Pierwsza synchronizacja z partnerem to pełne wysłanie, z tymi samymi regułami intencji co kolejne rundy.
Elementy o tym samym globalnym id scalają się per pole. Singletony (ustawienia konta, wbudowane instancje
`native`, projekt scratch) mają stałe klucze. Nietknięte wartości konta i wbudowanych instancji są
oznaczane `edited=false`; skonfigurowana strona wygrywa z nimi także przy późniejszym utworzeniu
świeżego komputera, zmianie kierunku zaproszenia i restarcie. Lokalne zapisy zmienionych pól dostają
`edited=true`. Nie ma komputera głównego ani priorytetu nowszego łącza.

Starsze wersje bez znacznika są rozpoznawane zachowawczo: znana wartość domyślna singletonu bez `prev`
jest nietknięta; pozostałe wartości traktujemy jako skonfigurowane. Brak historii intencji nie pozwala
odtworzyć dawnego świadomego resetu. Warto zaktualizować oba komputery przed ponownym włączeniem
Share configuration; starszy gateway nadal stosuje swoje dawne reguły. Znaczniki i `seen` mieszczą się
w istniejącym JSONB rekordów. Migracja **0110_config_field_ancestry** dodaje `config_history.ancestry`,
aby jawny wybór zachował również przechodnich autorów alternatywy po restarcie i przekazaniu przez
trzeci komputer. Starsze wpisy historii mają pustą ancestry i nadal można je przywrócić.

Ścieżki CLI, `homePath`, `shadowHomePath`, `userConfiguration.sourcePath`, pliki logowania i magazyn systemowy logowania pozostają
na komputerze wykonującym CLI. Definicja instancji (w tym argumenty i wybór własnego logowania)
jest wspólna, ale `ownLogin` nie przenosi żadnego logowania. Włączenie i nadpisania konkretnego
workera stosuje tylko jego dom; kopia rekordu workera u partnera nigdy nie staje się konfiguracją
lokalnego workera. Zmienne wskazujące domy CLI są zastrzeżone i nie są zwykłymi zmiennymi instancji.

`userConfiguration` synchronizuje tryb Claude (`ISOLATED`, `LOCAL`, `SHARED`) i wybór
instrukcji, skilli oraz hooków jako jedno pole. Odbiorca zachowuje własny katalog
źródłowy, a nowa instancja korzysta z domyślnego katalogu CLI urządzenia. Nadpisanie
workera zastępuje całą politykę; brak nadpisania oznacza dziedziczenie instancji.
Brak polityki w starszym zapisie zachowuje izolację. Codex i Grok dopuszczają tylko
tryb izolowany. Rekord wspólnej definicji nie zawiera katalogu źródłowego;
zdalny odczyt `GetInstanceWorker` nadal zwraca runtime domu wybranego workera.
Ścieżka może być bezwzględna, równa `~` albo zaczynać się od `~/` lub `~\`; rozwinięcie następuje
na workerze, nigdy względem katalogu domowego gatewaya.
Zmiana nadpisania workera sprawdza jego właściciela; cudzy worker nie jest celem zapisu.

Elementy o różnych id, ale tej samej **tożsamości**, stają się jednym elementem. Scalenie jest deterministyczne:
kanoniczne id to mniejsze, drugie jest aliasem, a pola scalają się per pole. Każdy komputer liczy ten sam
wynik niezależnie, także później, gdy taki element powstanie offline na dwóch komputerach.

| Rodzaj | Tożsamość |
|---|---|
| instancja endpoint | harness, znormalizowany endpoint albo tożsamość proxy, ten sam klucz (porównuje odbiorca po odszyfrowaniu) |
| instancja native z własnym logowaniem | harness i nazwa bez rozróżniania wielkości liter |
| proxy | rodzaj, znormalizowany adres i ten sam sekret (porównuje odbiorca) |
| projekt | jeden znany git origin wszystkich workspace'ów ([projekty](#projekty-jako-tożsamość)) |
| instrukcja | harness i nazwa |
| skill | źródło (adres, ref, ścieżka), a bez źródła nazwa |
| marketplace | znormalizowane repozytorium |
| plugin | marketplace i nazwa pluginu |
| konto connectora | typ, adres i tożsamość konta z metadanych dostawcy; bez metadanych dokładna nazwa, tylko jedno dopasowanie; przy nagłówkach także te same poświadczenia |
| aplikacja OAuth | typ connectora |

Inny klucz przy tym samym endpoincie oznacza dwa konta, więc elementy pozostają osobne. Różna treść skilla,
instrukcji albo pluginu o tej samej tożsamości nie ginie: przegrana treść staje się kolejną wersją elementu.

### Odzyskanie konfiguracji po nadpisaniu przy linkowaniu

Wcześniejszy bootstrap używał wyłącznie `updated_at`, więc świeży `native` mógł zastąpić nazwę,
rodzaj połączenia, argumenty lub `ownLogin` działającej instancji. Same ścieżki zostawały lokalne.
Utrata `ownLogin` mogła przy ponownym przygotowaniu domu usunąć lokalny plik logowania instancji,
jeżeli worker próbował zamiast niego dowiązać nieistniejący login urządzenia.

1. Zaktualizuj oba komputery. Na komputerze z uszkodzoną instancją otwórz Settings → Linked computers.
2. W zachowanych notkach **Merged with …** / **Changed on two computers** przywróć pola instancji
   przez **Restore** (historia jest lokalna i wygasa po 90 dniach). Sekret jest widoczny wyłącznie
   jako „A different key”; Restore korzysta z zachowanego szyfrogramu.
3. W Settings → Providers wybierz instancję i właściwego workera. Sprawdź rodzaj połączenia,
   własne logowanie oraz lokalne ścieżki i nadpisania. Bez historii trzeba je ustawić ręcznie.
4. Odśwież stan konta. **Sign in** pokazuje polecenie z katalogiem logowania i plikiem CLI
   zgłoszonym przez tego workera: dla własnego logowania to izolowany dom instancji, dla logowania
   urządzenia to źródłowy dom CLI. Windows używa PowerShell. Przycisk w błędzie tury otwiera tę
   instancję i workera; nie wykonuje logowania automatycznie. Po zalogowaniu odśwież i wybierz **Retry**.

Historia konfiguracji nie zawiera plików logowania Claude ani tokenów z pęku kluczy. Jeżeli plik został
usunięty, przywrócenie `ownLogin` nie odzyska jego zawartości: wymagane jest ponowne logowanie.

### Projekty jako tożsamość

Status (2026-11-24): kolor projektu, zdjęcie i ich reset synchronizują się jako
niezależnie wersjonowane pola wspólnego rekordu.

Projekt jest rekordem wspólnym: nazwa, kolor, zdjęcie, rodzaj, archiwizacja, ustawienia projektu (bez workspace'u) i pole
`origin`. Workspace'y są rekordami workera i należą do jego domu. Partner bez workspace'u projektu
widzi go z workspace'ami innych komputerów. Picker workera wybiera wtedy komputer.

`origin` liczy dom z `project_workspaces.git_origin` (migracja **0072_workspace_origin**,
`normalizeGitOrigin` w `@canopy/domain/projects`). Wartość jest niepusta tylko wtedy, gdy wszystkie lokalne
workspace'y projektu mają ten sam znany origin. Scalanie stosuje reguły pickera projektów według git origin: formy HTTPS, SSH i scp to ta sama tożsamość,
a lokalne ścieżki, `file:` i brak origin nie są tożsamością. Dwa różne projekty z tym samym origin
na jednym gatewayu blokują scalanie całej grupy, bo nie zgadujemy, do którego dołączyć. Projekt bez origin
nigdy nie scala się automatycznie. Projekty scratch mają jeden stały klucz.

Po scaleniu `projectChoices` grupuje najpierw po globalnym id (alias wskazuje kanoniczny projekt), a potem,
jak dotąd, po origin. Lokalne rekordy, wątki i workspace'y zachowują swoje id. Nowy wątek na workerze B
z projektu kanonicznego dostaje id projektu z B przez alias. Zmiana nazwy na dowolnym komputerze zmienia
ją wszędzie.

Etap 3 publikuje `Project.global_id` (801); `Project.id` pozostaje lokalnym id odbiorcy. Rekordy potomne
`project_settings` i projektowy `worktree_policy` mają globalny klucz projektu. Zmiana origin przechodzi
przez ten sam zegar co inne pola. Po późnym odkryciu origin scalenie może ukryć wcześniejszą kopię bez
lokalnych workspace'ów; wybiera wiersz z lokalnym katalogiem i nie przepisuje kluczy obcych. Dwa wiersze
z lokalnymi katalogami pozostają osobne. Liście `originAmbiguous.<node_id>` przenoszą origin, dla którego
dany komputer ma kilka aktywnych projektów. Każdy komputer zmienia tylko własny znacznik; zwykły zapis
u partnera nie kasuje cudzej obserwacji. Usunięcie niejednoznaczności czyści własny znacznik, a projekty
zarchiwizowane nie są kandydatami scalenia. Już uzgodnione aliasy
są trwałe: późniejsze dodanie drugiego projektu o tym samym origin blokuje kolejne scalenia, ale nie
rozdziela istniejącej tożsamości. Bez tej reguły późniejsze odkrycie katalogu wymagałoby przepisywania
lokalnych referencji i odwracania wcześniej zsynchronizowanych edycji.

Archiwizacja jest polem wspólnym, a tombstone oznacza usunięcie konfiguracji. Oba ukrywają projekt
i anulują jego lokalne harmonogramy. Lokalny wiersz oraz katalogi zostają do Restore i historii wątków;
przywrócenie konfiguracji nie uruchamia ponownie anulowanych harmonogramów ani zarchiwizowanych wątków.
Dodawanie katalogu korzysta również ze znanego origin wspólnego projektu bez lokalnego workspace'u.
W widoku Projects nie ma etykiet zakresu. „Workspaces” pokazuje workera i komputer; katalogi innych
komputerów pozostają przy domu; ustawienia workerów edytuje się zdalnie. Polityka konta i projektu jest wspólna bez `location`, a
zakres z workerem pozostaje lokalny. Protokół i UI 0050 nie działają po migracji 0075; deklaracje proto
pozostają zarezerwowane dla zgodności kontraktu.

### Role agentów projektu

Po włączeniu **Share configuration** po obu stronach każdy gateway zapisuje role przy swoim
lokalnym projekcie. Rekord `project_role` ma klucz złożony z globalnego ID projektu i sluga.
Scalenie projektów po origin przenosi również ich role. Projekty o tej samej nazwie bez wspólnej
tożsamości zachowują odrębne katalogi. Wyłączenie współdzielenia zatrzymuje wymianę zmian.
Następne połączenie z włączoną synchronizacją wznawia ją z zapisanego kursora.

Utworzenie, import, edycja i usunięcie wersjonują cały dokument jednego sluga. Usunięcie
zostawia znacznik, dzięki któremu późniejszy odczyt dawnych plików z workera nie przywróci roli.
Jawna edycja ma pierwszeństwo przed automatycznym przejęciem dawnego pliku. Zmiany różnych
ról zachowują się niezależnie. Równoczesne jawne edycje tej samej roli rozstrzyga zegar HLC,
a pominiętą wersję można przywrócić z historii współdzielonej konfiguracji.

Gateway przesyła oryginalny Markdown przez pole `secret` strumienia konfiguracji.
Każdy dokument ma limit 64 KiB. Odbiorca sprawdza jego SHA-256 i frontmatter oraz zapisuje
rolę i kursor w jednej transakcji. Treść wersji jest zaszyfrowana w `config_secrets` i w historii
konfliktów lokalnym kluczem odbiorcy. Powiadomienia nie zawierają treści definicji.
Starszy gateway obsługujący wspólną konfigurację może zachować i przekazać rekord
jako nieznany. Po aktualizacji odtwarza katalog z zapisanych rekordów.

Nadpisania w YAML, również nieobsługiwane, pozostają w źródłowym dokumencie.
Przy odczycie roli gateway rozpoznaje lokalny profil dostawcy według współdzielonej tożsamości
instancji. Własne polecenie ACP pozostaje przypisane do komputera, na którym wybrano profil.
Próba uruchomienia roli bez odpowiedniej instancji zwraca błąd. Włączenie ról projektu nadal
określa, czy można z nich skorzystać.

### Środowisko agentów

Biblioteka Settings → Agent environment jest wspólna (`config-sync/environment-*.ts`). Rekordy mają uuid
elementu jako globalne id i pola:

| Rodzaj | Pola |
|---|---|
| `instruction` | `name`, `harness`, `selector`, `fragments` (cała lista), `deviceHome`, `platformHome` |
| `skill` | `name`, `harnesses`, `selector`, `deviceHome`, `platformHome`, `source` (adres, ref, ścieżka, konto), `autoUpdate`, `pinned`, `selected`, `version.<sha256>` |
| `marketplace` | `name`, `source`, `catalog` (`{hash, commit}`) |
| `plugin` | `name`, `marketplace` (globalne id), przypisanie jak skill, `selected`, `version.<sha256>` |

**Wersje po treści.** Każda niezmienna wersja jest osobnym polem `version.<hash>` z `{commit, checksum}`,
a `selected` wskazuje hash wybranej. Dwa komputery, które offline wgrały inną treść tego samego skilla,
tworzą dwa różne pola: obie wersje zostają na obu komputerach, a `selected` scala się jak każde pole
(późniejszy wygrywa, drugi wybór jest w notce z Restore). Pola wersji tylko przybywają; lokalny zapis ich
nie kasuje. Numery wersji są lokalne: odbiorca nadaje kolejny numer wersji, której nie miał, więc ta sama
treść może mieć na dwóch komputerach inny numer. Tożsamością wersji jest hash.

**Lokalne zostaje** to, co opisuje maszynę: nadpisania maszyn (`overrides`), tagi, raporty, drift
i rozstrzygnięcia oraz wynik sprawdzenia upstream
(`checkedAt`, kandydat, preview, błąd). Selektor może wskazywać workery innych komputerów po uuid;
każdy gateway stosuje go tylko do swoich workerów, a zapis z innego komputera zachowuje takie id.
Tagi są widoczne również w rekordach workerów. „Computers & preview” i „Machine overrides” pokazują
workery z grupy konfiguracji, pogrupowane według komputera. Podgląd i wyjątki są odczytywane na żądanie
z domu przez `GetWorkerEnvironment`; nie stanowią replikowanej biblioteki. `SetWorkerEnvironmentOverride`
zmienia tylko wyjątek wskazanego workera, z rewizją odczytaną z domu. Przypięcie wersji skilla wskazuje
hash treści zamiast lokalnego numeru wersji; plugin podąża za zatwierdzoną wersją biblioteki.
Dla skilli dom zwraca także identyfikator używany w raporcie i nazwę katalogu artefaktu.
Widok komputera dopasowuje lokalne kopie do biblioteki domu. `ArchiveWorkerSkill` przekazuje
identyfikator celu, token kopii z raportu i oczekiwaną rewizję domu. Dom zleca
aktywnemu workerowi archiwizację tej kopii i zwraca widok wybranego workera. Po wykonaniu
operacji widok odświeża raport. Archiwizacja zachowuje definicję i przypisania skilla.
`PreviewWorkerSkill` odczytuje na żądanie pliki jednej kopii z bieżącego raportu.
Zapis z kreatora dodaje przejrzane pliki do wspólnej biblioteki gatewaya klienta.
Przy niedostępnym domu lista workera pozostaje widoczna, a zmiany są zablokowane z powodem obecności.

**Konto źródła.** Dla konta z Connectors → GitHub (mobile: Settings → GitHub) pole `source.credentialAccountId` zawiera
`github:<GitHub user ID>:<repository ID>`. Obie liczby przechodzą do innych komputerów
bez tłumaczenia. Każdy dom pobiera aktualizacje przez własne połączenie tego samego konta
z dostępem do tego repozytorium. Poświadczenia konta GitHub pozostają w domu.
Dla konta connectora pole zawiera lokalne id. Zapis tłumaczy je na
globalne id, odbiór na lokalne, a Check upstream ponownie rozwiązuje alias (konto mogło dotrzeć później).
Podczas oczekiwania Check upstream kończy się „This source's connected account hasn't arrived on this
computer. Wait for sharing to finish, then try again.” Zainstalowane wersje działają dalej, bo są już
w bibliotece. Po odebraniu konta odbiorca używa jego poświadczeń bez ponownego logowania.

**Zgoda na plugin** to checksum wybranej wersji. Odbiorca zapisuje wersję wyłącznie wtedy, gdy hash treści,
checksum artefaktu i checksum w polu wersji się zgadzają, a harnessy pasują do manifestu. Otrzymany plugin
nie potrzebuje drugiego potwierdzenia: właściciel zatwierdził dokładnie te bajty.

Usunięcie to tombstone jak przy instancjach: odbiorca kasuje definicję (wersje zostają), a partnerzy widzą
jedną notkę „Deleted on Laptop B at 14:02.” z Restore, które przywraca wszystkie pola, także wybraną wersję.
Notki i Restore są na górze strony Agent environment. Element, którego wybrana wersja jeszcze nie dotarła,
ma stan „Waiting for files from a linked computer” i zachowuje poprzednią wersję; lokalny zapis go nie cofa.

### Treść biblioteki

Treść wersji (pliki skilla, bundle pluginu, katalog marketplace'u) nie jedzie w strumieniu `WatchConfig`:
artefakt ma do 25 MiB, a pole rekordu najwyżej 2 MB. Rekord niesie tylko hash, a treść przechodzi osobno:

- **Adres treści** to SHA-256 tekstu JSON zapisanego w bazie (`config_content_hash(jsonb)`, migracja
  **0076**). Tekst `jsonb` jest kanoniczny, więc ta sama treść ma ten sam hash na każdym komputerze.
- **`ConfigSyncService.GetConfigBlob(ConfigBlobRequest{hash})`** zwraca strumień `ConfigBlobChunk`
  (po 4 MiB, pierwszy z rozmiarem, najwyżej 128 MiB). Służy tylko partnerowi z łączem przenoszącym
  konfigurację (jak `WatchConfig`) i nie przechodzi przez relay. Szuka wyłącznie w bibliotece tego właściciela
  (`agent_skill_versions`, `agent_plugin_versions`, `agent_marketplace_catalogs`); inny hash daje `NOT_FOUND`.
- **Odbiorca** po zatwierdzeniu partii szuka hashy z żywych rekordów, których nie ma w żadnej tabeli
  biblioteki, i pobiera je od komputera, który wysłał partię: po jednym, każdy w osobnej transakcji.
  Sprawdza hash bajtów, potem artefakt jak upload (`validateSkillFiles` / `validatePluginFiles`, checksum
  manifestu i checksum z rekordu) i zapisuje dokładnie otrzymany tekst. Treść, którą ma już inny element
  tego właściciela, kopiuje lokalnie bez pobierania.
- Brakująca lub niepoprawna treść nie zmienia biblioteki. Bajty z innym hashem są odrzucane, a odbiorca
  pyta o nie ponownie po każdej kolejnej partii, także od innego partnera grupy. Treść o zgodnym hashu,
  która nie przechodzi walidacji, daje „Not supported on this computer”.

Dzięki temu stan rekordów pozostaje mały i idempotentny, a duże bajty przechodzą tylko raz, na żądanie,
z weryfikacją.

### Rekordy workerów i edycja zdalna

Dom publikuje rekord `worker` każdego swojego workera: nazwę, system, tagi, instancje na workerze
(włączenie, nadpisania bez wartości sekretów), nadpisanie częstotliwości CLI i ustawienia worktree workera.
Partnerzy zapisują go jako kopię tylko do odczytu. Rekord z cudzym `home_node_id`
zmieniony przez kogokolwiek poza domem jest odrzucany.

Edycja ustawień workera z innego komputera to wywołanie do domu przez trasę etapu 2. `SERVED` obejmuje
`RenameWorker`, `SetInstanceWorker`, `SetWorkerCliUpdateSettings`,
`SetEnvironmentTags`, `GetWorktreeSettings` i `UpdateWorktreeSettings` z workerem,
`RefreshProviders`, `InstallCli`, `CheckCliUpdates`, `StartProviderLogin` i `ListDirectory`.
`GetInstanceWorker` odczytuje bez sekretów nadpisania instancji i odziedziczony runtime domu;
`GetWorkerEnvironment` i `SetWorkerEnvironmentOverride` obsługują podgląd i wyjątki środowiska.
Polecenie konfigurowalnego agenta ACP oraz jego nadpisania można odczytać i zmienić wyłącznie
w domu workera. Zdalne `GetInstanceWorker` i `SetInstanceWorker` odrzucają taki profil.
`ArchiveWorkerSkill` i `PreviewWorkerSkill` dotyczą pojedynczej kopii skilla na wskazanym workerze.
Dom wykonuje je własnymi handlerami jako właściciel tego gatewaya. Każde id workera i workspace'u musi
należeć do domu. Żądanie mieszające komputery jest odrzucane.
W `SetInstanceWorkers` pole `all_workers` jest wspólne, a workery innych komputerów dostają
`SetInstanceWorker`. Relay nie przenosi żadnej z tych metod.
Obie strony zapisują `audit_log` `computer.config.worker.sent` / `.received`.
Odczyty nie tworzą wpisów audytu. Providers, Agent environment i Worktrees używają
`ListWorkerRecords` do list workerów pogrupowanych według komputera. Offline worktree pokazuje zapisane
nadpisania bez zgadywania wartości dziedziczonych; pozostałe odczyty szczegółów wymagają połączenia z domem.

Capability `remote_worktrees` pozwala kompozytorowi pobrać `ListGitRefs` i wybrać worktree
na komputerze workspace'u. `ListWorktrees` zbiera listy z dostępnych domów; żądanie ze wskazanym
workerem, projektem lub worktree trafia do jego domu. `CleanupWorktrees`, `RemoveWorktree`
i `RevealWorktree` także wykonuje dom, z jego kontrolą właściciela i polityką.
Discovery git odbywa się wyłącznie na workerze trzymającym checkout; ścieżki nie są odtwarzane
na komputerze wywołującym. Wpisy utworzone poza Canopy są tylko do odczytu i rejestrowane
dopiero przy pierwszym użyciu przez wątek. Starszy dom bez capability odrzuca wybór worktree.
Reguły odkrywania, rejestracji i zgodności workerów opisuje [worktrees.md](worktrees.md#worktree-utworzone-poza-canopy).

Status instancji providera pochodzi z domu workera: `Worker.provider_instances.status` w `GetOverview`
i `WatchOverview` przenosi pełny `InstanceOnWorker` (uwierzytelnienie, wersję CLI, raportowany rodzaj
połączenia, czas sprawdzenia i zgodność konfiguracji). Dom buduje go z `ConfigApplied` danego workera,
po zastosowaniu jego nadpisań; odbiorca nie odtwarza go ze swojej definicji instancji. Rekord `worker`
pozostaje informacją o konfiguracji, bez raportu dostępności. Partner starszy albo bez aktualnego
raportu daje „Status from … unavailable”; brak danych nie oznacza logowania urządzenia.

Na bezpośrednim łączu ze wspólną konfiguracją lustro przelicza identyfikatory instancji na lokalne przy odczycie. Dotyczy to bieżącego dostawcy wątku, zmiany oczekującej w kolejce, wpisów historii i profili workera. Dom dołącza do metadanych lustra pary lokalnego i globalnego identyfikatora, gdy różnią się na tym komputerze. Identyfikatory natywnej sesji i jej przypisania zachowują wartość nadaną w domu.

Trwałe lustro zachowuje publiczne `Worker.providers` (rodzaj, dostępność, wersję i powód) oraz
metadane pickera `provider_instances`, bez konfiguracji dostępu i danych kont. Pickery web i mobile
uznają również dostępność w publicznych instancjach, gdy starszy wydawca lustra pominął `providers`.

Telefony i przeglądarki nie trasują niczego. Metody zarządzania wymagają tokenu serwisowego BFF jak dziś.
Partner nigdy nie zmienia rekordu wspólnego przez `RemoteRequest`, tylko przez `WatchConfig`. Model nie ma
dostępu do żadnej z tych metod. Niedostępny dom daje od razu powód z obecności („Laptop B is unreachable
since 19:42”), a UI zostawia ostatnią znaną wartość tylko do odczytu.

### Rozłączenie

Unlink usuwa kursor partnera i kopie rekordów jego workerów (kaskada do `computer_peers`).
Wspólne rekordy, wartości, sekrety, aliasy i tombstony zostają na obu komputerach, które dalej działają
samodzielnie. Ponowne połączenie to bootstrap. Te same globalne id scalają się per pole bez duplikatów,
a usunięcia z czasu rozłączenia stosują się według HLC, z notką i Restore.

### Zgodność wersji

`COMPUTER_LINK_PROTOCOL` zostaje 1. Capability `config_sync` jest negocjowana jak w etapach 2–8,
a proto zmienia się wyłącznie addytywnie. Pierwsza wiadomość strumienia (`ConfigHello`) podaje obsługiwane
rodzaje i wersję schematu każdego z nich. Odbiorca zapisuje rodzaje i pola, których nie zna, w `config_items`
bez materializacji. Publikuje je dalej i nie gubi ich przy własnej zmianie elementu. Wartość, której nie da
się zastosować lokalnie (np. nieznany rodzaj proxy), zostaje w rekordzie ze stanem „Not supported on this computer”
i powodem.

Partner bez `config_sync` nie dostaje ani nie wysyła konfiguracji. Gateway sprawdza capability obu stron
(własne hello i ostatnie hello partnera) i podaje w `LinkedComputer.config_update_node_id`, który komputer
wymaga aktualizacji; przy braku po obu stronach wskazuje siebie. Settings → Linked computers pokazuje
„Laptop B runs 0.2.0-nightly.65 and needs an update to share configuration.” albo „This computer needs an
update to share configuration.” Przełącznik Share configuration pokazuje wtedy wybór tej strony i pozostaje
dostępny; wybór jest zachowany i działa po aktualizacji („Sharing starts after the update.” / „Sharing stays
off after the update.”). Wyłączenie w tym stanie nie pyta o potwierdzenie, bo nic nie jest jeszcze
udostępniane. Nowe gatewaye nie ogłaszają `shared_config` z 0050; `config_sync` mają wersje od
0.2.0-nightly.67.

### Migracja z 0050

Migracja każdego etapu nadaje rekordy wszystkim istniejącym elementom swoich rodzajów, z HLC z `updated_at`.
Elementy oznaczone w `computer_shared_items` jako wspólne mają już te same klucze u partnerów i scalają się
bez aliasów. Nieoznaczone stają się wspólne i przechodzą bootstrap. Otwarte pytania z
`computer_shared_conflicts` stają się wpisami historii z notką: wygrywa nowsza wartość, druga zostaje
do przywrócenia. Kopie lokalne po wyłączeniu udostępniania są zwykłymi elementami i scalają się według
tożsamości. Etap 3 migruje projekty i usuwa tabele `computer_shared_*`, pętlę `shared_config`,
`ShareSetting`, `ShareScope`, `ConflictDialog`, `ConflictHint` i `SharedConfigOverview`.
`GetSharedConfig`/`ManageSharedConfig` i `SharedConfigService` zostają w proto jako przestarzałe.

### UI wspólnej konfiguracji

- **Wspólne bez znaczka.** Ustawienia konta wyglądają tak samo jak bez połączonych komputerów.
- **Komputer:** grupy ustawień komputera (Network access, Desktop, aktualizacje, ścieżki CLI instancji,
  lokalizacja worktree) mają w opisie „This computer”. Preferencje przeglądarki dalej mówią „This device”.
- **Worker:** listy workerów w Settings → Workers, Providers (instancja na workerach), Agent environment,
  Worktrees i Connectors (dostęp) obejmują workery wszystkich komputerów, pogrupowane po komputerze:
  najpierw „This computer”, potem partnerzy po nazwie. Wiersz pokazuje nazwę workera i komputera.
  Worker niedostępnego komputera jest wyszarzony, z „Unreachable since 19:42”, a kontrolki są wyłączone
  z tym samym powodem co API.
- **Picker workera wybiera komputer** w kompozytorze, przy tworzeniu bota i harmonogramu nowego wątku.
  Nie ma osobnego wyboru komputera ani nagłówków komputerów. Płaska lista pokazuje dostępne workery
  najpierw, potem pozostałe, w obu grupach po nazwie; Offline i Unreachable zachowują powód z obecności.
  Powtarzające się nazwy rozróżnia cichy sufiks komputera, a zamknięty picker pokazuje samą nazwę workera.
  Zakresy domu bota, edytowanego harmonogramu i domyślnych ustawień pozostają bez zmian.
- **Notki:** „Laptop B also changed this at 14:02.” przy elemencie, z Restore i Dismiss, oraz grupa
  „Changed on two computers” w Settings → Linked computers. Instancja pokazuje swoje notki na górze
  szczegółów, Proxies na górze listy, a usunięte instancje grupa „Deleted on another computer” w Providers.
  Providers i Proxies nie mają przełącznika udostępniania. Sekcja Runtime instancji mówi
  „This computer: CLI paths and homes. Launch arguments apply on every linked computer.”
- **Stan synchronizacji** przy partnerze: „Configuration up to date”, „Syncing configuration…”, „Needs
  an update to share configuration”, „Clock is 12 min ahead”. Przełącznik Share configuration i skład
  grupy: [per łącze](#udostępnianie-per-łącze).
- Tekst według [copy.md](copy.md). Każdy etap z UI ma audyt §8 w opisie PR.

### Etapy wspólnej konfiguracji

Status: **wszystkie etapy 1–7 zaimplementowane**. Stos `feat/linked-shared-config-N`.
Każdy etap to zamknięty fragment, który przechodzi CI. Bazą etapu 1 jest
`dev`. Numery migracji zakładają, że `feat/linked-projects-by-origin` (0072) wejdzie pierwszy. Przy rebase
nadajemy kolejne numery od najwyższego. Testy: dwa (w etapie 1 także trzy) prawdziwe gatewaye z osobnymi
bazami SQLite i kluczami sekretów, przypięte mTLS, skryptowane workery. Bez testów UI.

1. **Silnik i ustawienia konta.** `config_items`, `config_clock`, `config_history`, `config_aliases`,
   `config_peer_cursors` (**0073_config_sync**), HLC, `ConfigSyncService.WatchConfig` i `ConfigHello`,
   capability `config_sync`, materializacja `user_settings` (wszystkie sekcje konta) i migracja sekcji
   z 0050, notki i stan synchronizacji w Settings → Linked computers. Share configuration per łącze
   (`computer_peers.share_config`, `peer_share_config`, ramka `ConfigSharing`), rekordy `computer`,
   skład grupy i przełącznik w oknie parowania oraz przy partnerze.
   Testy: zmiana na A widoczna na B na żywo; zmiany offline obu stron w różnych polach scalone; współbieżne
   to samo pole: ten sam zwycięzca na obu, przegrana w historii, Restore dochodzi do obu; restart w trakcie
   partii i ponowienie; kursor z inną epoką; zbieżność A–B–C bez łącza A–C; pola komputera nie wychodzą;
   rekord innego właściciela nie wychodzi; partner bez capability. Per łącze (trzy gatewaye): W–P1
   wyłączone i P1–P2 włączone, więc zmiany W nie docierają do P1 ani P2 i odwrotnie, także po restarcie
   i reconnect; `WatchConfig` przez wyłączone łącze odrzucone przed wysłaniem rekordu; wyłączenie w trakcie
   strumienia go zamyka; po wyłączeniu obie strony zachowują wartości, a dalsze zmiany idą osobno; kopie
   rekordów workerów spoza grupy znikają; ponowne włączenie scala bez duplikatów, z notkami; tylko strona,
   która wyłączyła, może włączyć.

   Implementacja etapu 1 używa migracji **0073_config_sync**, po **0072_workspace_origin**.
   `config_sync` nie ogłasza starego `shared_config`; obsługa 0050 dla instancji, modeli i projektów
   została zastąpiona migracjami ich rodzajów w etapach 2–3. Nieznane rodzaje, pola i wartości zostają
   w rekordach i przechodzą dalej; nieznana wersja schematu nie jest materializowana. Usunięcie zachowuje
   sam zegar tombstone oraz nowsze liście przywracające element; przegrane wartości są w lokalnej historii.
2. **Instancje, modele i proxy.** Materializacja `provider_instances` (bez ścieżek) i `proxies`, sekrety
   z ponownym szyfrowaniem, tożsamość endpointu i proxy, aliasy, kolizja sluga, tłumaczenie
   `provider_profile_id`/`proxy_id` w `routed.ts`, migracja instancji i modeli z 0050 (**0074_config_providers**).
   Testy: zmiana nazwy instancji na A widoczna na B (zgłoszony błąd); klucz z innym ciphertextem, B go
   odszyfrowuje, brak w BFF, logach i na workerze innego komputera; ta sama instancja na obu przed połączeniem
   scalona w jedną; inny klucz pod tym samym endpointem daje dwie; usunięcie i przywrócenie; wątek z A na
   workerze B używa instancji z aliasem; przez łącze bez Share configuration klucz nie przechodzi, a wątek
   na workerze B używa instancji B.
   Implementacja etapu 2: migracja **0074_config_providers** (`config_secrets`, `config_history.ciphertext`,
   pytania 0050 o instancje i modele zamienione na historię; nowsza wartość wygrywa, połączenie zdalne zostaje
   do Restore, wartości sekretów pytań nie są przenoszone). Rekordy instancji i proxy powstają przy starcie
   gatewaya i przy każdym lokalnym zapisie w tej samej transakcji (`config-sync/provider-records.ts`); pole
   bez wersji dostaje HLC z `updated_at` wiersza. Lokalny zapis najpierw blokuje `config_clock`, tak jak
   przyjmowana partia. Pola instancji: `label`, `kind`, `baseUrl` (bez proxy), `proxy` (globalne id),
   `accentColor`, `launchArgs`, `ownLogin`, `userConfiguration` (bez `sourcePath`), `allWorkers`, `favorites`, `hidden`, `shown`, `custom`, `apiKey`,
   `env.<NAZWA>`. Pola proxy: `name`, `kind`, `baseUrl`, `codex`, `secret`. Instancje endpoint są i tak
   zamieniane na zapisane proxy, więc ich klucz zwykle jest sekretem proxy. Nowe zmienne przychodzą
   w kolejności nazw; potem każdy komputer zachowuje swoją kolejność. Partia przyjmuje proxy przed
   instancjami, a instancja, której proxy przyszło później, dostaje je po partii.
3. **Projekty i polityka worktree.** Rekord projektu z `origin`, ustawienia projektu, `worktree_settings` konta
   i projektu, scalanie po origin zgodne z `projectChoices`, migracja projektów z 0050, usunięcie tabel
   i UI 0050 (**0075_config_projects**). Testy: projekty z tym samym origin na A i B scalone bez zmiany lokalnych id;
   niejednoznaczny origin bez scalenia; nowy wątek na workerze B w projekcie kanonicznym; archiwizacja
   na wszystkich; `location` zostaje lokalne.
4. **Środowisko agentów.** Instrukcje, skille, pluginy i marketplace'y z wersjami, selektory i nadpisania po
   uuid workera (każdy gateway stosuje tylko swoje workery) (**0076_config_agent_environment**).
   Testy: skill zapisany na A instalowany na workerze B; ta sama nazwa i inna treść daje dwie wersje;
   nadpisanie dla workera B nie zmienia workera A.
   Implementacja etapu 4: migracja **0076_config_agent_environment** (`updated_at` elementów, `content_hash`
   wersji, `agent_marketplace_catalogs`), `GetConfigBlob` w `canopy.link.v1` ([treść](#treść-biblioteki)).
   Zapis biblioteki najpierw blokuje `config_clock`, potem `agent_environments`, i zapisuje rekordy w tej
   samej transakcji (`environmentTransaction`), jak przyjmowana partia. Partia przyjmuje marketplace przed
   pluginami; plugin, którego marketplace albo treść przyszły później, stosuje się po ich przyjęciu.
   Nadpisania maszyn zostają lokalne ([środowisko agentów](#środowisko-agentów)). Tożsamość scalania z tabeli
   bootstrapu: instrukcja (harness, nazwa), skill (źródło albo nazwa), marketplace (repozytorium, ref,
   ścieżka), plugin (globalne id marketplace'u i nazwa).
5. **Connectory.** Konta, poświadczenia i aplikacje OAuth jako sekrety, stan per komputer, odświeżanie
   tokenów (**0077_config_connectors**). Testy: konto połączone na A działa w bocie na B; ciphertext inny
   na B; równoległe odświeżenie z rotacją refresh tokenu kończy się jednym ważnym tokenem na obu;
   tokeny nie trafiają do logów ani BFF.
   Implementacja etapu 5: migracja **0077_config_connectors** dodaje `updated_at` aplikacji OAuth.
   Gateway inicjalizuje rekordy `connector` i `oauth_app` ze znacznikami czasu domeny. Każdy wspólny zapis,
   także wynik refresh, najpierw blokuje `config_clock` i zapisuje rekord w tej samej transakcji.
   Pola konta: `type`, `name`, `url`, `transport`, `authKind`, `projectAccess`, `allBots`, `tools`,
   `accountIdentity`, `credentials`; aplikacji: `type`, `credentials` (client id i sekret razem).
   `projectAccess` przechowuje `allProjects` i listę `projectIds` w jednej wersji, z globalnymi
   identyfikatorami projektu. Grant odebrany przed projektem zaczyna działać po odebraniu projektu.
   Odbiorca uwzględnia aliasy także po zmianie kanonicznego id. Brak pola oznacza brak grantu,
   a odwołanie istniejącego dostępu zapisuje pustą listę z nową wersją. Odbiorca pomija dawne
   `allWorkers` i `worker.connectors`.
   `credentials` idzie wyłącznie przez `config_secrets`, nigdy przez `GetConfigBlob`. Odbiór aplikacji
   i kont poprzedza źródła skilli; aliasy zachowują lokalne id oraz granty. Tożsamość dostawcy jest hashem
   metadanych konta, a nie client id ani tokenu. Stan, ostatnie użycie i namespace zostają lokalne.
   Diagnoza `connector_accounts.error` (migracja **0079_connector_errors**) również zostaje lokalna.
   Nieudany Test nie zmienia rekordu ani rewizji wspólnej konfiguracji; udany Test publikuje tylko
   rzeczywistą zmianę narzędzi. Zmiany wspólnej nazwy, dostępu i katalogu nie usuwają lokalnej diagnozy.
   Odebranie faktycznie nowych poświadczeń usuwa stary błąd, nie kopiuje wyniku testu partnera.
   Nowsze poświadczenia usuwają lokalny stan needs reconnect; starszy zegar ich nie nadpisze.
   Delete nie odwołuje tokenu: tombstone zachowuje zaszyfrowane poświadczenia do Restore przez 90 dni.
   Disconnect odwołuje dostęp i replikuje usunięcie poświadczeń. Restore usuniętego konta zachowuje
   flagę All projects. Dostęp poszczególnych projektów wymaga ponownego nadania.
   UI nie oznacza wspólnego konta; stan lokalny opisuje „This computer”, konflikty i usunięcia mają Restore.
   Granty botów pozostają w domu. Konsolidacja przenosi zweryfikowane granty z zatwierdzonego konta
   i tłumaczy id projektów na tożsamości celu.
6. **Rekordy workerów i edycja zdalna.** Rekord `worker`, rozszerzony `SERVED`,
   audyt, listy workerów wszystkich komputerów w ustawieniach (**0078_config_workers**). Testy: zmiana
   nadpisania instancji workera B z A zapisana tylko w bazie B; częstotliwość CLI workera B; niedostępny B
   daje natychmiastowy błąd i nic nie zostaje zastosowane po powrocie; partner nie może zapisać rekordu
   cudzego workera ani mieszać id; kopia rekordu czytelna offline; edycja ustawień workera przez łącze
   bez Share configuration odrzucona.
   Implementacja etapu 6: migracja **0078_config_workers** (rekord `worker` i `computer` zawsze ma dom,
   indeks kopii po domu, indeks audytu, `proxies.worker_scoped`). Dom zapisuje rekordy przy starcie, po każdej
   zmianie widocznej w overview, po edycji z innego komputera i co 30 s (`config-sync/worker-records.ts`,
   `computers/runtime-workers.ts`). Pola: `name`, `os`, `arch`, `hostname`, `revoked`, `tags`,
   `automaticTags`, `cliUpdateCheckMinutes`, `workspaces`
   (`{id, project, path, worktrees}`), `instances` (mapa `harness:globalne id` → `{enabled, keySet,
   overrides, env}`, tylko nazwy) i `worktree` (mapa globalne id projektu, `""` = zakres workera →
   ustawienia). Nazwy pól rekordu nie mogą zawierać `:` ani `-`, dlatego instancje i zakresy są mapami
   w jednym polu. Odbiorca odrzuca kopię, której zegar nie jest zegarem domu albo która niesie sekret,
   a kopię własnego workera ignoruje. Kopie nie mają notek.
   Klucz workera dla instancji endpoint dom zapisuje jako proxy tego workera (`worker_scoped`): nie ma rekordu
   `proxy`, nie ma go w Settings → Proxies i instancja nie może go użyć, więc klucz nie opuszcza domu.
   `SERVED` obejmuje `GetWorktreeSettings` (odczyt bez audytu), a nie obejmuje `SetInstanceWorkers`: ta
   lista ma pole wspólne `all_workers`, więc wywołujący zapisuje je lokalnie, a workerom innych komputerów
   wysyła `SetInstanceWorker` z różnicą względem rekordu. `SetEnvironmentTags` od partnera pomija rewizję
   biblioteki wywołującego: tagi jednego workera nie kolidują z resztą biblioteki. Każdy dom grupy, którego
   dotyczy zmiana listy, musi być osiągalny, zanim cokolwiek zostanie zapisane. Nadpisanie wspólnego proxy workera
   (`proxy_id`) jest tłumaczone przez aliasy w etapie 7. Worker komputera z grupy,
   ale bez bezpośredniego łącza, jest tylko do odczytu („Change this worker's settings on “Laptop B”.”).
   UI etapu 6: Settings → Workers i strona workera. Listy z [UI](#ui-wspólnej-konfiguracji)
   (Providers, Agent environment, Worktrees) są uzupełnione w etapie 7.
   Testy: `tests/integration/config-sync-workers.test.ts`.
7. **Rzeczy z domem tworzone z dowolnego komputera.** `CreateBot` i `CreateSchedule` trasowane według workera
   z pickera; edycja harmonogramów partnera. Bez migracji. Testy: bot utworzony z A na workerze B mieszka
   w bazie B; harmonogram wątku B edytowany z A; odmowa przy niedostępnym domu.
   Implementacja etapu 7: `CreateBot` wskazuje konkretny worker, `CreateSchedule` wątek albo konkretny
   workspace nowego wątku; ten komputer jest domem. Zapis wykonuje własny handler domu po sprawdzeniu
   capability zdalnych wątków i właściciela. Share configuration nie jest potrzebne. Edycja, archiwizacja
   i usuwanie bota oraz edycja i status harmonogramu wracają do domu; listy harmonogramów są agregowane,
   a aktualizacje idą przez overview. Utworzenie jest audytowane po obu stronach bez treści ani sekretów.
   Picker uruchamiania obejmuje wszystkie połączone komputery; pickery ustawień tylko grupę konfiguracji.
   Nowe odczyty i zapis wyjątku środowiska są addytywnymi RPC UI; protokół łącza i schemat bazy bez zmian.
   Testy: `tests/integration/config-sync-execution.test.ts`, z rzeczywistym workerem i testowym harness.

### Podglądy załączników

Filmy używają tej samej kwalifikacji id i autoryzacji domu. Metadane i odczyty
`GetAttachment.offset/limit` przechodzą przez łącze; nowy dom pobiera wycinek
bloba z bazy. BFF składa strumień HTTP Range z ograniczonych odczytów. Starszy
dom ignorujący te pola zwraca cały plik w granicach limitu uploadu; BFF używa
jednej takiej odpowiedzi dla zakresu, bez powtarzania pełnego pobrania.

Id załącznika z historii i wzmianki w tekście zachowuje kwalifikator domu
(`uuid~node`). `GetAttachment` jest odczytem dozwolonym przez łącze; dom nadal
sprawdza właściciela. Odczyt po samym lokalnym UUID nie szuka pliku na innych
komputerach. Bajty nie są częścią lustra.

Dom sprzed obsługi `preview` ignoruje to addytywne pole i zwraca pełny plik.
Gateway odbierający ogranicza taką odpowiedź do 128 KiB i ustawia `truncated`;
pełne pobranie pozostaje bez zmian. Brak miniatury przy nieaktualnych metadanych
pozwala pobrać oryginał z tego samego domu. Inne odmowy, zwłaszcza własność,
polityka i dostępność, nie uruchamiają tego fallbacku.

Nieosiągalny dom daje „Available when <computer> is connected.”. BFF zwraca
JSON z oczyszczonym powodem i zakresem `computer`, bez cache błędów; log zawiera
wariant odczytu, kod RPC i oczyszczony komunikat, bez identyfikatorów, bajtów
ani przyczyn transportowych. Podglądy obrazów i tekstu pokazują ten powód oraz
Retry. Zamontowany podgląd ponawia odczyt po zmianie obecności domu lub
odtworzeniu połączenia klienta. Dotyczy to także mobilnego odczytu Connect.
W web i desktopie aktualizacja metadanych połączonego komputera z niezmienionym
stanem połączenia zachowuje załadowany obraz i przycisk otwierania podglądu.

### Podglądy plików workspace

Linki do plików w wiadomościach nie są załącznikami ani częścią lustra: `ReadThreadFile` z kwalifikowanym
ID wątku trafia do domu wątku i jego workera. Tam odbywa się kontrola właściciela i rozstrzygnięcie
względem `threads.cwd`, również dla osobnego worktree. `item_id` wskazuje turn do podpowiedzi ścieżek;
goła nazwa może dać jeden plik, wybór kilku ścieżek albo jawny brak wyniku z przeszukanymi ścieżkami.
Nieosiągalny dom lub worker daje błąd połączenia, a nie informację o usunięciu pliku.

Capability workera `thread_file_preview_v1` przenosi metadane rozstrzygnięcia oraz tekst i bajty binarne
do 2 MiB. Istniejące RPC przez strumień łącza dzieli odpowiedź na porcje 32 KiB; limity i kontrola
przepływu pozostają wspólne z innymi odczytami. Jawny odczyt pliku ma timeout 35 s zamiast limitu
agregowanych list. Web i mobile pokazują obrazy z wymiarami i rozmiarem, chowają binarne Edit
i wykonują kolejne operacje na rozstrzygniętej ścieżce. Podgląd nie udostępnia URL do lokalnego dysku
domu ani nie otwiera aplikacji na innym komputerze. Szczegóły: [protocol.md](protocol.md#folder-i-pliki-wątku).

### Strony historii klientów

Klient z `page_size` otrzymuje najpierw odpowiednie okno z lokalnego lustra,
a następnie świeże okno domu przez istniejącą trasę stage 2. Nie czeka na
partnera, żeby pokazać zsynchronizowaną treść. Ramki snapshot i delta lustra
zachowują `history_version` domu, więc lokalne strony mają tę samą wersję
historii. Jeżeli starsze lub nieaktualne lustro nie pasuje do wersji żądanej
strony, odczyt tej strony przechodzi do domu zamiast łączyć różne historie.
Boty i wymiany również przekazują żądanie strony i kursor.
Identyfikatory tur i itemów podlegają temu samemu kwalifikowaniu co pozostałe
odpowiedzi. Starszy dom ignoruje addytywne pola stron i zwraca pełną historię.
Bez sieci strony są wycinane z pełnego lustra partnera. Odczyt ma `syncing=true`;
lokalny kursor `offline:…` pozwala wznowić to samo okno bez powtórzenia treści,
ale nigdy nie jest akceptowany jako checkpoint domu. Po powrocie domu klient
dostaje świeży ogon. Lustro partnera nadal jest pełne, niezależnie od okna
klienta. Nie powstaje drugi dziennik synchronizacji.

### Testy wspólnej konfiguracji

Każdy etap dodaje testy integracyjne `tests/integration/config-sync-*.test.ts` opisane w etapach
i sprawdza nową bazę oraz aktualizację starszego pliku SQLite. Testy bezpieczeństwa sprawdzają owner scoping, brak wartości
sekretów poza łączem i odrzucanie zapisów rekordów workera spoza domu.

### Federacja Issues

`ListIssues` wymaga `owner_issue_list_v1` na łączu. Każdy dom sięga do własnych kont
i wiąże generację stron z właścicielem oraz bieżącym uprawnieniem połączenia.
Identyfikator źródła kwalifikowany identyfikuje dokładnie jeden dom. Filtr
wspólnego projektu jest tłumaczony na lokalną tożsamość na bezpośrednim
połączeniu z aktywnym Share configuration po obu stronach. Projekt kwalifikowany
wybiera konkretny dom. Zmiana dostępu lub utrata domu, który uczestniczył w
migawce, wymaga odświeżenia listy. [Kontrakt BFF](ui-api.md#lista-issues)

Widok Issues dopisuje nazwę komputera do grupy i konta, gdy ta sama etykieta
występuje w kilku domach. Dom offline albo bez obsługi listy ma komunikat nad
listą. Zgłoszenie z partnera otwiera nowy wątek z edytowalnym tekstem zamiast
wzmianki, bo wzmianka sprawdza dostęp kontem lokalnego gatewaya.
[Nowy wątek z issue](threads.md#nowy-wątek-z-issue)

### Federacja list modułów w wersji 2

Gateway z kontraktem list w wersji 2 ogłasza w `ClientCapabilities` pole
`module_list_contract_version = 2`, a partnerom capability
`project_pr_list_v2` i `owner_issue_list_v2` obok `project_pr_list_v1`
i `owner_issue_list_v1`. Żądanie `ListProjectPullRequests` lub
`ResolveProjectPullRequest` z filtrem `involvement`, `review_status`,
`checks_status`, `linked_only`, `repository` albo z `refresh`/`refresh_source_ids`
wymaga na łączu `project_pr_list_v2`. Żądanie `ListIssues` z `author`,
`provider`, `repository` albo odświeżeniem wymaga `owner_issue_list_v2`.
Bez takich pól obowiązują capability v1, więc starsze domy uczestniczą w
liście jak dotąd. Pośrednik przekazuje capability v2 domu dalej tylko wtedy,
gdy sam je obsługuje, bo musi rozumieć tę samą semantykę listy.

BFF sprawdza wersję kontraktu przed odczytem. Gdy filtry wersji 2 są włączone,
lista z kilku domów oznacza dom bez capability v2 (albo wymagający aktualizacji)
stanem `unsupported` z diagnozą `filter_unsupported` i akcją `update_computer`
(**Update Canopy on this computer to use these list filters.**). Gdy starszy jest
lokalny gateway, tak samo oznacza wszystkie domy. Projekt lub źródło
wskazujące jeden starszy dom kończy się `Unimplemented`, które BFF zwraca jako
HTTP 426. Odpowiedź BFF ustawia `capabilities` na `false`, gdy lista działa
w wersji 1, a klient ukrywa wtedy nieobsługiwane filtry i szybkie chipy.
[Kontrakt BFF](ui-api.md#lista-pull-requestów-projektów)
