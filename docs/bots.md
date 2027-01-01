# Boty

Status (2027-01-01, kod źródłowy). W prywatnym czacie [dostęp bota do pulpitu](#dostęp-bota-do-pulpitu)
obejmuje katalog MCP komputera docelowego i wskazówki po odmowie akcji w tle
na Macu. Właściciel ponownie zatwierdza rozszerzony zakres katalogu. Dostępność w kanałach zależy od [wydania](release.md).

Status (2027-01-01, kod źródłowy). W Slacku, Telegramie i Discordzie bot może
[aktualizować listę zadań i poprawiać własne wiadomości](#edycja-wiadomości-i-postęp-pracy).
Wynik pracy wysyła osobno. Dostępność w nightly, beta i stable zależy od [wydania](release.md).

Status (2026-12-31, kod źródłowy). W [obserwowanym kanale Slack](#odbiór-i-kolejka-wiadomości)
gateway zachowuje kolejność wiadomości z kanału głównego także wtedy, gdy autorzy
piszą na zmianę i bot odpowiada im w różnych wątkach. Dostępność w kanałach
zależy od [wydania](release.md).

Status (2026-12-31, kod źródłowy). W gatewayu z SQLite powiadomienia
[watchdogów procesów](execution.md#watchdogi-procesów) z tej samej tury
nie blokują [raportu do bota](#wysyłanie-wiadomości-do-wątków-projektu).
Dotyczy to też bezpośredniego subagenta. Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-26, kod źródłowy). Zgody na [operacje SSH](execution.md#stała-sesja-ssh)
z wątków zleconych przez bota rozstrzyga wyłącznie właściciel w wątku
lub w kolejce **Decisions**. Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-25, kod źródłowy). **Create bot** w webie i Desktopie otwiera
[wybór roli bota](bots-wizard.md#wybór-roli). Kreator proponuje instrukcje,
konta i pierwsze zadania. Właściciel decyduje o dostępie i wysyłce.
Dostępność w nightly, beta i stable zależy od [wydania](release.md).

Status (2026-12-22, kod źródłowy). W webie i Desktopie czat bota używa tych
samych tabel Markdown i [ikon witryn](ui-api.md#ikony-witryn-w-wiadomościach)
co wątki. Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-21, kod źródłowy). Właściciel może poprosić bota w prywatnym czacie
o [otwarcie strony lub obsługę telefonu](#przeglądarka-i-urządzenia-w-czacie).
Bot wykonuje zadanie w swojej odpowiedzi, także przy wyłączonych wątkach.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-21, kod źródłowy). W prywatnym czacie bot może sam
[obsługiwać aplikacje na wybranym komputerze](#dostęp-bota-do-pulpitu).
Nie tworzy w tym celu wątku ani projektu. **Stop reply** zatrzymuje jego pracę.
W webie i Desktopie podgląd jest w prawym panelu. Na telefonie dotknij
paska nad polem wiadomości, aby rozwinąć obraz.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-20, kod źródłowy). [Not started by you](threads.md#not-started-by-you)
grupuje wątki według bota, który je utworzył. Zakres narzędzi archiwizacji bota
pozostaje bez zmian. Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-20, kod źródłowy). W webie, Desktopie i aplikacji mobilnej
[czat bota](#7-ui-czatu) pokazuje samodzielny załącznik bez pustego dymka.
Web i Desktop grupują powtarzające się godziny.
Potwierdzone [publikacje w komunikatorach](#wspólna-rozmowa-i-adres-odpowiedzi)
mają wspólny nagłówek i osobną godzinę przy każdej wiadomości.
Odpowiedź na zaparkowane pytanie prowadzi do pytania. Gdy właściciel odpowie
jeszcze w trakcie tury bota, dymek odpowiedzi pojawia się po ostatniej wiadomości tej tury.
Podczas czytania historii nagłówek zajmuje mniej miejsca.
Po wysłaniu wiadomość od razu pojawia się w rozmowie, a pole pisania jest puste.
Web, Desktop i aplikacja mobilna odświeżają [szkic](#szkice-i-załączniki-w-rozmowie)
po wysyłce z innego urządzenia.
Dostępność zależy od [wydania](release.md).

Status (2026-12-20, kod źródłowy). Gateway [sprawdza pochodzenie pytań](#bezczynna-kolejka) dopiero po wykryciu oczekującej prośby. [Komunikatory](#odbiór-i-kolejka-wiadomości) budzą kolejkę botów tylko po dodaniu tury. Dostępność zależy od [wydania](release.md).

Status (2026-12-20, kod źródłowy). W prywatnym czacie można [zezwolić botowi na użycie pulpitu](#dostęp-bota-do-pulpitu) na jedno zadanie albo zapamiętać zgodę dla tego bota i komputera. Canopy samo dobiera miejsce pracy na wybranym komputerze. Wątek może nadal pytać o poszczególne czynności. Dostępność zależy od [wydania](release.md).

Status (2026-12-17, kod źródłowy). Bot może zaplanować [jedną ponowną próbę wysłania odpowiedzi na Slacku](#odbiór-i-kolejka-wiadomości), jeśli Slack odmówi dostępu do kanału. Dostępność zależy od [wydania](release.md).

Status (2026-12-17, kod źródłowy). W prywatnym czacie bot może [przekazać wybór właściciela](#3-wykonanie-i-odtwarzanie) do lokalnego wątku także po zakończeniu pytającej tury i restarcie gatewaya. Dostępność zależy od [wydania](release.md).

Status (2026-12-17, kod źródłowy). W webie, Desktopie oraz na iOS i Androidzie [panel bota](#panel-rozmowy) pokazuje pytania, zlecone wątki i najbliższe terminy. Można w nim zlecić nową rutynę. [Historia rutyny](#historia-rutyny) pokazuje przebiegi i działania bota poza prywatną rozmową. Dostępność zależy od [wydania](release.md).

Status (2026-12-16, kod źródłowy). W [rozmowie z botem](#wspólna-rozmowa-i-adres-odpowiedzi) karty ze Slacka, Telegrama i Discorda pokazują dostępne nazwy nadawców i kanałów. Dostępność zależy od [wydania](release.md).

Status (2026-12-16, kod źródłowy). Bot dostaje [powód ograniczenia wyboru narzędzi](automation-tools.md#zlecenie-bota-na-wskazanym-komputerze).
Przy zadaniu z komunikatora instrukcja rozróżnia to ograniczenie i dostęp wątku do sekretów projektu. Dostępność zależy od [wydania](release.md).

Status (2026-12-16, kod źródłowy). Po zgodzie na logowanie bot może kontynuować zadanie, gdy wcześniej odczytał historię lub otrzymał potwierdzenia innych operacji. [Warunki wznowienia](bots-harness.md#wznowienie-sesji). Dostępność zależy od [wydania](release.md).

Status (2026-12-16, kod źródłowy). Worker sprawdza [izolację przeglądarki](#zakres-izolacji) niezależnie od numeru wersji Codex CLI. W prywatnym czacie bot dostaje wcześniejszą odpowiedź właściciela, gdy wątek ponawia ten sam zestaw pytań w ramach zlecenia. Dostępność zależy od [wydania](release.md).

Status (2026-12-16, kod źródłowy). Bot może wypełniać formularze i [zalogować się przez sejf](#sejf-osobisty), wrócić do tej samej przeglądarki, kontynuować niezależne zadanie po decyzji właściciela i zatrzymać wskazaną delegację. Dostępność zależy od [wydania](release.md).

Status (2026-12-15, kod źródłowy). Właściciel może [przejąć przeglądarkę wątku](#przejęcie-przeglądarki-wątku) z karty w prywatnym czacie z lokalnym botem. Nowa delegacja Browser działa w osobnej sesji Codexa z ograniczonym zestawem narzędzi. Po zwrocie agent może kontynuować zlecenie w tej samej witrynie. Bot uwzględnia w raporcie poprawki z tego czatu. Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-15, kod źródłowy). [Sejf osobisty](#sejf-osobisty) pozwala nadać botowi stały dostęp do wybranych pól dla konkretnej witryny. Płatność wykonuje właściciel. Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-15, kod źródłowy). Przy [jednoznacznym poleceniu właściciela](#jednoznaczne-polecenie-właściciela) bot może usunąć wskazany lokalny wątek albo dodać konektor bez ponownego pytania. Może też [wybrać komputer do zadania](automation-tools.md#zlecenie-bota-na-wskazanym-komputerze). Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-15, kod źródłowy). Na prośbę właściciela w prywatnym czacie bot może [dodać sobie konektor](connectors.md#konfiguracja-w-rozmowie-z-botem). Jeśli potrzebuje logowania lub tokenu, właściciel kończy konfigurację na karcie w rozmowie. Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-15, kod źródłowy). Gateway utrzymuje [rozmowę na Discordzie](#kanał-głosowy-discorda) po zamknięciu ustawień. Właściciel może przywołać bota poleceniem `/join-channel` lub wiadomością w Canopy albo na Discordzie. Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-14, kod źródłowy). Gateway zachowuje numeryczną ścieżkę przydzieloną przez Discorda podczas [łączenia głosu](#kanał-głosowy-discorda). W razie odrzucenia przydziału log podaje kategorię błędu bez wartości pól. Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-14, kod źródłowy). Web i Desktop wykrywają [kanał głosowy Discorda](#kanał-głosowy-discorda) po powiązaniu konta właściciela. Uczestnicy włączają przekazywanie głosu do Codexa na czas rozmowy. Trasy tekstowe zachowują własne uprawnienia. Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-13, kod źródłowy). Właściciel wybiera, które boty mogą [zlecać zadania na tymczasowych workerach](#zadanie-na-tymczasowym-workerze), kiedy wymagają zgody oraz czy pobierają kod z lokalnego workspace’u, czy z dozwolonej gałęzi przez SSH.

Status (2026-12-13, kod źródłowy). Przy [wysyłce wiadomości do wątku](#wysyłanie-wiadomości-do-wątków-projektu)
bot dowiaduje się o archiwizacji przed pytaniem o zgodę, jeśli może odczytać wątek.

Status (2026-12-13, kod źródłowy). [Rozmowa głosowa z botem Codex](#rozmowa-głosowa-z-botem-codex) działa w prywatnym czacie w webie, Desktopie, na iOS i Androidzie przez Realtime V3. Dostępność wyboru głosu zależy od wersji CLI bota.

Status (2026-12-12, kod źródłowy). **Decisions** w webie i Desktopie udostępnia
wszystkie oczekujące karty właściciela z prywatnego czatu bota, również
kilka pytań tego samego bota.

Status (2026-12-12, kod źródłowy). Powiadomienia CI dołączone do trwającej
tury nie blokują już pytań ani raportu dla bota, który zlecił pracę z komunikatora.
[Połączenie z wątkami](#połączenie-z-wątkami)

Status (2026-12-13, kod źródłowy). W webie, Desktopie, na iOS i Androidzie właściciel może przygotować
[rutynę na podstawie odpowiedzi bota](#rutyna-z-odpowiedzi-bota) w prywatnym czacie.

Status (2026-12-12, kod źródłowy). Właściciel może wybrać głos i rozmawiać z botem Codex w prywatnym czacie w webie i Desktopie. [Rozmowa głosowa z botem Codex](#rozmowa-głosowa-z-botem-codex)

Status (2026-12-12, kod źródłowy). Boty analizują klatki filmów, a przy obsłudze audio w Codexie i Groku także dźwięk. [Szkice i załączniki w rozmowie](#szkice-i-załączniki-w-rozmowie)

Status (2026-12-08, kod źródłowy). Gdy prywatny raport od agenta proponuje aktualizację zgłoszenia rozpoczętego na Slacku, bot może przygotować odpowiedź w oryginalnym wątku. Właściciel zatwierdza tekst i miejsce wysyłki na karcie w Canopy. [Połączenie z wątkami](#połączenie-z-wątkami)

Status (2026-12-08, kod źródłowy). Pytania zadane bezpośrednio w prywatnym czacie bota oraz parkowane pytania przebiegów w tle czekają na odpowiedź bez limitu czasu. Odpowiedź uruchamia kontynuację, także po restarcie gatewaya. [Parkowane pytania i zgody](#parkowane-pytania-i-zgody)

Status (2026-12-08, kod źródłowy). W webie, Desktopie, na iOS i Androidzie awatar bota jest wyrównany do dolnej krawędzi dymka. [UI czatu](#7-ui-czatu)

Status (2026-12-13, kod źródłowy). W webie, Desktopie, na iOS i Androidzie można wygenerować kontur maskotki z opisu, obrazu referencyjnego lub obu naraz. Kreator i ustawienia bota używają wybranej instancji i modelu. [Kreator](bots-wizard.md) · [Generowanie kształtu maskotki](#generowanie-kształtu-maskotki)

Status (2026-12-08, kod źródłowy). W prywatnym czacie karta pytania lub zgody
pozostaje nad odpowiedzią już podczas strumieniowania, tak jak w zapisanej
historii. [UI czatu](#7-ui-czatu)

Status (2026-12-08, kod źródłowy). Prywatny raport z tury lokalnego wątku
obejmuje wiadomości właściciela i wynik, również gdy w turze pojawiła się
wiadomość lub raport subagenta. Właściciel może też polecić botowi obserwowanie
kolejnych wyników wątku przez `subscribe_thread` i zakończyć obserwację przez
`unsubscribe_thread`. Cofnięcie botowi dostępu do projektu usuwa jego
subskrypcje w tym projekcie i powiadamia aktywnego bota w prywatnym czacie.
[Połączenie z wątkami](#połączenie-z-wątkami)

Status (2026-12-07, kod źródłowy). Bot otrzymuje pytania i wynik obserwowanej tury
także wtedy, gdy ta tura doprecyzowała bezpośredniego subagenta wiadomością
`steer` albo kolejną turą `send_message`, a subagent nie przyjął innych wejść
ani odpowiedzi z interakcji.
[Połączenie z wątkami](#połączenie-z-wątkami)

Status (2026-12-07, kod źródłowy). Właściciel może ustawić politykę zgód bota na **Never (full access)** (`full_access`) w ustawieniach bota lub w menu karty zgody na webie, Desktopie, iOS i Androidzie po potwierdzeniu. W tym trybie dozwolone akcje bota wykonują się bez kart zgód, z zachowaniem pytań `ask_user`, istniejących oczekujących kart, polityki zgód puli, zgody na pulpit, potwierdzenia adresu serwera wybranego przez bota oraz granic dostępu do projektów, konektorów i komunikatorów. [Polityka zgód](#stałe-reguły-zgody)

Status (2026-12-06, kod źródłowy). W webie i Desktopie pomiar szerokości tabeli
na potrzeby podglądu zachowuje pozycję przewijania rozmowy.
[Szeroki podgląd wiadomości](#7-ui-czatu)

Status (2026-12-06, kod źródłowy). W webie i Desktopie prywatny czat z botem i czat grupowy używają wspólnego pola wiadomości. W obu czatach ma tę samą wysokość przy jednej linii i tak samo rośnie przy dłuższej wiadomości. [Grupy botów](pokoje-botow.md#pytanie-do-grupy)

Status (2026-12-06, kod źródłowy). W webie i Desktopie zdarzenia wątków w prywatnym czacie bota pokazują skrócony tytuł w odnośniku z oznaczeniem projektu oraz fragment odpowiedzi z raportowanej tury, gdy jest dostępny. [Połączenie z wątkami](#połączenie-z-wątkami)

Status (2026-12-06, kod źródłowy). Prywatne odpowiedzi botów w webie, Desktopie,
na iOS i Androidzie odsłaniają pełne linie Markdown jak odpowiedzi w wątkach.
Przy włączonych animacjach przez etykiety pracy bota i zleconego wątku przesuwa
się delikatny połysk.
[Dymki i status](#7-ui-czatu)

Status (2026-12-06, kod źródłowy). Web i Desktop pokazują zapisany status
prywatnego czatu bota razem z historią przy ponownym otwarciu rozmowy.
[Historia na urządzeniu](#historia-na-urządzeniu-i-odczyt-przyrostowy)

Status (2026-12-06, kod źródłowy). Prywatna rutyna, wyzwalacz, pobudka i kontynuacja pracy właściciela mają takie same uprawnienia bota jak jego wiadomość w Canopy. Po otrzymaniu wyniku bot może na przykład zarchiwizować utworzony przez siebie wątek. Właściciel może włączyć taki sam dostęp także w rozmowach tego bota z innymi odbiorcami. [Uprawnienia bota w różnych turach](#uprawnienia-bota-w-różnych-turach)

Status (2026-12-06, kod źródłowy). Gdy obserwowana tura czeka na uprawnienie, bot, który ją uruchomił, dostaje prośbę i może przez `answer_interaction` jednorazowo zezwolić na działanie lub odmówić. Dotyczy to wszystkich trybów zgód bota. W historii wątku widać, że decyzję podjął bot. [Reguły zgody](#stałe-reguły-zgody)

Status (2026-12-06, kod źródłowy). W webie i Desktopie nagłówek rozmowy z botem pokazuje ikonę synchronizacji po 250 ms. [Historia na urządzeniu](#historia-na-urządzeniu-i-odczyt-przyrostowy)

Status (2026-12-06, kod źródłowy). W prywatnym czacie na iOS i Androidzie przesunięcie rozmowy w lewo pokazuje godziny widocznych wiadomości. Przesunięcie dymka w prawo otwiera odpowiedź z cytatem. [Panel rozmowy](#panel-rozmowy)

Status (2026-12-06, kod źródłowy). W webie i Desktopie rozmycie wiadomości stopniowo narasta od dolnej krawędzi nagłówka ku górze w rozmowach prywatnych i pokojach. Kliknięcie wyśrodkowanej maskotki lub nazwy pod nią otwiera profil bota. [Panel rozmowy](#panel-rozmowy)

Status (2026-12-06, kod źródłowy). Bot może zadać w prywatnym czacie do czterech pytań w jednej karcie. W webie, Desktopie, na iOS i Androidzie właściciel może wybrać jedną lub kilka opcji zgodnie z typem pytania, dopisać własny tekst i wysłać odpowiedzi razem. [Zgody, pytania i edycja](#zgody-pytania-i-edycja)

Status (2026-12-06, kod źródłowy). W panelu **Bots** w webie, Desktopie, na iOS i Androidzie możesz założyć grupę botów i otworzyć ją z listy rozmów pod jej nazwą. Założenie grupy możesz też zlecić botowi w prywatnym czacie Canopy, a do istniejącej grupy zaprosić bota poleceniem w rozmowie. We wspólnym czacie widać wiadomości właściciela, odpowiedzi poszczególnych botów i zamówioną syntezę. W rozmowach z botami awatar w treści wiadomości wyróżnia wyłącznie zapisaną wzmiankę o bocie. [Grupy botów](pokoje-botow.md) · [Kontrola zakończenia](finish-check.md)

Status (2026-12-06, kod źródłowy). Właściciel może udostępnić grupie plik lub wybrane pola potwierdzenia operacji. Podgląd wiąże wersję źródła z epoką grupy. [Materiały grupy](#materiały-grupy)

Status (2026-12-05, kod źródłowy). Gdy bot jest wolny, gateway od razu kolejkuje turę dla każdego dopasowania aktywnej reguły, bez limitu godzinowego. Podczas tury bota grupuje kolejne zdarzenia osobno dla każdego wyzwalacza. Reguły wstrzymane przez dawny limit czekają, aż właściciel je wznowi. [Obsługa zdarzeń](#zapis-dopasowanie-i-tura)

Status (2026-12-05, kod źródłowy). Bot może sprawdzić, co stało się z wcześniejszą wysyłką lub zleceniem po odbudowie sesji. Rutyny rozróżniają oczekiwanie na zgodę, przyjęcie żądania, wykonanie, odmowę, błąd i niepotwierdzony wynik. [Historia i potwierdzenia](#odczyt-historii-przez-bota)

Status (2026-12-05, kod źródłowy). W webie, na desktopie i telefonie formularz tworzenia bota pokazuje podgląd maskotki, nazwę, kształty i kolory. Przy dostępnym modelu wystarczy wpisać nazwę i zatwierdzić. Profil grupuje rutyny, wyzwalacze i przypomnienia. [Kreator](bots-wizard.md) · [Panel rozmowy](#panel-rozmowy)

Status (2026-12-05, kod źródłowy). Instrukcje dla wątku delegowanego
z komunikatora wskazują przekazanie zweryfikowanego pliku botowi, jeśli
rozmowa źródłowa może go otrzymać. [Połączenie z wątkami](#połączenie-z-wątkami)

Status (2026-12-04, kod źródłowy). W czacie botów w webie i na desktopie przyciski
załączania i wysyłania są wyśrodkowane w pionie przy jednej linii tekstu.
[Kompozytor](#7-ui-czatu)

Status (2026-12-04, kod źródłowy). Bot może wyszukać starsze wiadomości i otworzyć
załączniki dostępne w bieżącym zakresie rozmowy po odbudowie sesji modelu.
[Odczyt historii](#odczyt-historii-przez-bota) · [Załączniki](#szkice-i-załączniki-w-rozmowie)

Status (2026-12-03, kod źródłowy). Operacje plikowe bota, sprawdzanie katalogu workspace’u i przygotowanie worktree zwalniają transakcję na czas oczekiwania na workera. Gateway ponownie sprawdza dzierżawę i uprawnienia przed zapisem wyniku. [Wykonanie i odtwarzanie](#3-wykonanie-i-odtwarzanie)

Status (2026-12-03, kod źródłowy). Po zatwierdzonej odpowiedzi asynchronicznej dostarczonej do tej samej obserwowanej tury gateway sprawdza pochodzenie odpowiedzi także przy przekazywaniu kolejnego pytania. Gdy źródło pasuje do obserwacji, bot otrzymuje pytanie w trakcie tury. [Wykonanie i odtwarzanie](#3-wykonanie-i-odtwarzanie)

Status (2026-12-03, kod źródłowy). Restart gatewaya w trakcie wysyłki odpowiedzi do komunikatora oznacza jako niepewną tylko przerwaną odpowiedź, a nie całą zajętą partię. Potwierdzenia heartbeat Discorda nie czekają na zapis wolnych zdarzeń. [Odbiór i kolejka wiadomości](#odbiór-i-kolejka-wiadomości) · [Telegram i Discord](#telegram-i-discord)

Status (2026-12-02, kod źródłowy). Gdy zatwierdzona odpowiedź bota na pytanie asynchroniczne trafia do tej samej obserwowanej tury, gateway uwzględnia źródło wywołania przy sprawdzaniu, gdzie można dostarczyć raport końcowy. [Połączenie z wątkami](#połączenie-z-wątkami)

Status (2026-12-02, kod źródłowy). Bot może podać `scratch` jako projekt w `start_thread`, wskazując workspace **No project** na wybranym workerze. Gateway rozpoznaje projekt przed wyświetleniem karty zgody. [Wątki](#wątki)

Status (2026-12-02, kod źródłowy). Tworzenie bota, jego ustawienia i zmiana modelu po błędzie odpowiedzi w webie i na desktopie używają kontrolek modelu, poziomu rozumowania i prędkości z kompozytora wątku. [Interakcje](bots-wizard.md#wygląd-i-interakcje)

Status (2026-12-02, kod źródłowy). Na wyraźną prośbę w prywatnym czacie Canopy bot z uprawnieniem Files może przygotować plugin. Gateway zapisuje propozycję dla właściciela, a **Review plugin** otwiera przegląd na webie lub Desktopie. Decyzję o aktywacji podejmuje użytkownik. [Plugin na prośbę użytkownika](plugins.md#plugin-na-prośbę-użytkownika)

Status (2026-12-01, kod źródłowy). Maskotki w aplikacji mobilnej współdzielą z webem i desktopem animacje stanów bota. [Zachowanie i ustawienia na telefonie](mobile.md)

Status (2026-12-01). Na gałęzi rozwojowej lista botów odczytuje dla każdego bota ostatnią widoczną wiadomość od końca indeksu rozmowy. Ten sam filtr widoczności obejmuje odpowiedzi prywatne i wiadomości z komunikatorów.

Na gałęzi rozwojowej (2026-12-01) właściciel może zastąpić prywatną historię bota podsumowaniem. [Podsumowanie i nowa sesja](#podsumowanie-i-nowa-sesja)

Na gałęzi rozwojowej (2026-12-01) SQLite wybiera następną turę bota z indeksu tur oczekujących i aktywnych tego bota. Z tego indeksu korzysta też odczyt aktywnych wykonań na potrzeby widoku właściciela. Sprawdzając, czy trzeba dostarczyć wynik lub pytanie z wątku, gateway odczytuje turę i pytania wskazane przez niedostarczone obserwacje.

Status (2026-12-01). Canopy, Slack, Telegram i Discord współdzielą rozmowę jednego bota.
Bot może podjąć w komunikatorze sprawę rozpoczętą w Canopy, odczytać wiadomości
z subskrybowanego czatu Telegrama i opublikować wynik z załącznikiem w wybranym
kanale lub w odpowiedzi pod konkretną wiadomością.
W kodzie źródłowym (2026-12-01) web, desktop, iOS i Android pokazują wiadomość
z komunikatora w obramowanym wierszu. Rozwinięcie odsłania nagłówek ze źródłem
lub celem wysyłki oraz pełną treść.
[Wspólna rozmowa i adres odpowiedzi](#wspólna-rozmowa-i-adres-odpowiedzi) · [Odczyt wiadomości z Telegrama](#odczyt-wiadomości-z-telegrama)

Status (2026-11-30). Dostęp bota do projektu obejmuje wysyłanie wiadomości
tekstowych do jego lokalnych wątków także między rozmowami. [Wysyłanie wiadomości do wątków projektu](#wysyłanie-wiadomości-do-wątków-projektu)

Status (2026-11-29). W prywatnym czacie właściciel może polecić botowi wysłanie
wiadomości lub odpowiedzi w wątku subskrybowanego kanału przez konto Slack Bot
skonfigurowane w Messages. Wysyłka korzysta z tokenu bota i zgody właściciela.
[Bezpośrednia wysyłka w Slacku](connectors.md#bezpośrednia-wysyłka-w-slacku)

Status (2026-11-29). Po zakończeniu pracy lokalnego wątku bot może odczytać
aktualne procedury, jeśli gateway potwierdzi delegację z prywatnego czatu, rutyny
lub wyzwalacza. Kontynuacja prywatnego czatu odzyskuje też historię rozmowy
i odczyt notatek. Instrukcje rozróżniają polecenie w zakresie pracy od zgody
egzekwowanej przez gateway. [Umiejętności bota](#umiejętności-bota)

Status (2026-11-29). W prywatnym czacie właściciel może poprosić bota o odczyt
wiadomości bezpośrednio z subskrybowanego kanału Slack, także sprzed rozpoczęcia
nasłuchiwania. Odczyt uwzględnia tekst z bloków i informacje o załączonych
plikach. [Odczyt kanału Slack](#odczyt-kanału-slack)

Status (2026-11-29). Bot z dostępem do bezpośredniej wysyłki na Slacku może przekazać do wskazanego wątku pliki z prywatnej rozmowy, również te zwrócone przez delegowany wątek. [Bezpośrednia wysyłka w Slacku](connectors.md#bezpośrednia-wysyłka-w-slacku)

Status (2026-11-29): właściciel może ograniczyć dostęp konkretnego bota do wybranych projektów w jego ustawieniach. [Dostęp do projektów](#dostęp-do-projektów)

Status (2026-11-29). Bot może bez karty archiwizować dostępne wątki,
które sam utworzył. Gateway sprawdza pochodzenie także dla wątków bocznych
objętych archiwizacją. Szczegóły w sekcji [Wątki](#wątki).
Dostępność w kanałach określa [promocja wydań](release.md).

Status (2026-11-29). Bot może poprosić o jedną zgodę na archiwizację wskazanej
listy lokalnych wątków. Szczegóły w sekcji [Wątki](#wątki), dostępność w kanałach
określa [promocja wydań](release.md).

Status (2026-11-29). W wysłanej wiadomości na czacie bota komentarz użytkownika
do cytatu jest widoczny obok znacznika cytatu w web, desktopie, iOS i Androidzie.

Status (2026-11-29). Web i desktop udostępniają szeroki podgląd pojedynczej
wiadomości w rozmowie, gdy tabela lub kod skorzystają z dodatkowej szerokości.

Status (2026-11-28): lista Bots rozróżnia pracę bota od pracy uruchomionych
przez niego wątków. Zlecenia są w jego szczegółach, w sekcji [Delegated threads](#aktywność-zleconych-wątków).
Dostępność w kanałach określa [promocja wydań](release.md).

Status (2026-11-28): wątek założony przez bota może dołączyć wybrane pliki z workspace’u do wiadomości dla tego bota. Bot może udostępnić załącznik w bieżącej rozmowie. Szczegóły w sekcji [Połączenie z wątkami](#połączenie-z-wątkami). Dostępność w kanałach określa [promocja wydań](release.md).

Status (2026-11-28): właściciel może przydzielić botowi dostęp do konkretnego repozytorium GitHub. Odczyt i opcjonalny zapis korzystają z konta GitHub w domu bota oraz z jego polityki zatwierdzeń. [Dostęp do repozytorium](github.md#dostęp-projektu-i-bota-do-repozytorium)

Status (2026-11-28): bot może uczyć się procedur w prywatnej rozmowie, poprawiać je po uwagach właściciela i stosować w kolejnych zadaniach. Opis działania znajduje się w sekcji [Umiejętności bota](#umiejętności-bota). Dostępność w kanałach określa [promocja wydań](release.md).

Status (2026-11-28): boty mają wyzwalacze zdarzeń wątków, CI PR-ów, harmonogramów,
limitów dostawców i sugestii nawyków. Bot subskrybuje typ zdarzenia
z jawnym zakresem i warunkami, a pasujące zdarzenia uruchamiają przebieg w tle.
Szczegóły w sekcji [Wyzwalacze zdarzeń](#wyzwalacze-zdarzeń). Dostępność w kanałach
określa [promocja wydań](release.md).

Status (2026-11-28): pytania i zgody w przebiegach w tle (rutyny, wyzwalacze,
pobudki) są parkowane. Przebieg nie blokuje kolejki bota, a decyzja właściciela
uruchamia kontynuację. Szczegóły w sekcji
[Parkowane pytania i zgody](#parkowane-pytania-i-zgody). Dostępność
w kanałach określa [promocja wydań](release.md).

Status (2026-11-27): boty odbierają pliki z wiadomości Telegrama i Discorda tak jak ze
Slacka. Szczegóły w sekcji [Pliki od uczestników](#pliki-od-uczestników). Dostępność
w kanałach określa [promocja wydań](release.md).

Status (2026-11-27): w rozmowie Slack, Telegram lub Discord z dostarczaniem odpowiedzi
`send_attachment` dołącza plik do odpowiedzi tury. Szczegóły w sekcji
[Pliki w odpowiedziach](#pliki-w-odpowiedziach). Dostępność w kanałach określa
[promocja wydań](release.md).

Status (2026-11-27): boty odbierają i wysyłają wiadomości także przez Telegram
(Bot API, long polling) i Discord (gateway WebSocket z wznawianiem sesji).
W web/desktop zakładka **Connectors → Messaging**, a na telefonie **Settings → Connectors → Messaging** zarządza
kontami Slack Bot, Telegram Bot i Discord Bot. Szczegóły w sekcji
[Telegram i Discord](#telegram-i-discord). Dostępność w kanałach określa
[promocja wydań](release.md).

Status (2026-11-26): subskrypcja Slack domyślnie dołącza do tury bota wspólny
kontekst kanału i jego wątków. Dostępność w kanałach określa
[promocja wydań](release.md).

Status (2026-11-26): właściciel może poprosić bota w prywatnym czacie o propozycję
motywu. W web i desktopie akcja **Review theme** otwiera podgląd w kreatorze.
Dostępność w kanałach określa [promocja wydań](release.md).

Status (2026-11-26): bot obsługujący Slack może zakończyć turę bez wysyłania
odpowiedzi ani powiadomienia. Dostępność w kanałach określa [promocja wydań](release.md).

Status (2026-11-25): cytaty w wysłanych wiadomościach w web i desktopie dopasowują
kolor do dymku w jasnym i ciemnym trybie.
Dostępność w kanałach określa [promocja wydań](release.md).

Status (2026-11-25): wiadomość zapisana w prywatnym czacie po zmianie modelu
czeka na nową turę po przekazaniu kontekstu. Dostępność w kanałach określa
[promocja wydań](release.md).

Status (2026-11-25): szczegóły zmian ustawień bota w web/desktop pokazują instrukcje
jako jednokolumnowy diff z zawijaniem tekstu oraz nagłówkiem przypiętym podczas przewijania.
Dostępność w kanałach określa
[promocja wydań](release.md).

Status (2026-11-24): w prywatnym czacie właściciel i bot mogą reagować na wiadomości drugiej strony.
Dodanie lub cofnięcie reakcji właściciela trafia do kontekstu bota.
Web i desktop rezerwują miejsce na przycisk reakcji już w historii z pamięci podręcznej.
Dostępność w kanałach określa [promocja wydań](release.md).

Status (2026-11-24): w prywatnym czacie właściciel może zapytać bota o treść
i wynik obsługi wiadomości z jego aktywnych subskrypcji Slack. Dostępność
w kanałach określa [promocja wydań](release.md).

Status (2026-12-08, gałąź rozwojowa): przy zwykłym wejściu na stronę startową
Bots web/desktop może ponownie otworzyć ostatnią rozmowę z botem, także po
przejściu z Threads. Profil klienta zapamiętuje rozmowę osobno dla każdego
gatewaya. Jeśli jest zapamiętana rozmowa, klient pokazuje stan ładowania do
czasu sprawdzenia listy botów i otwarcia czatu. Na odświeżenie listy przez
połączony komputer czeka do 10 sekund. Przy braku dostępnej rozmowy lub
potwierdzenia po tym czasie pojawia się ekran Bots z opcjami tworzenia.
Linki do konkretnych rozmów
oraz akcje Create bot i Create group zachowują swój cel.
Przywrócenie rozmowy nie uruchamia tury.
Dostępność w kanałach określa [promocja wydań](release.md).

Status (2026-11-24): kilka subskrypcji wyniku tej samej lokalnej tury kolejkuje
jeden raport dla danego bota i tego samego zakresu rozmowy lub rutyny.
Dostępność w kanałach określa [promocja wydań](release.md).

Status (2026-11-24): natywne boty Codexa używają aktualnego loginu wybranej instancji
w nietrwałym magazynie procesu tury. [Logowanie harnessów](bots-harness.md#logowanie-harnessów).

Status (2026-11-24): prywatna tura właściciela i zaplanowane wystąpienie jego rutyny
mogą wysłać wiadomość do lokalnego wątku o innym zakresie po jednorazowej zgodzie.
Dostępność w kanałach określa [promocja wydań](release.md).

Status (2026-11-24): kolejna pobudka zaplanowana przez prywatną pobudkę tego samego
bota zachowuje dostęp do delegacji z wcześniejszych pobudek w tym łańcuchu.
Dostępność w kanałach określa [promocja wydań](release.md).

Status (2026-11-24): [mobilny formularz Create bot](mobile.md) pokazuje nazwę,
model i instrukcje przed rozwijanymi opcjami oraz umieszcza przycisk utworzenia
pod przewijaną treścią. Dostępność w kanałach określa [promocja wydań](release.md).

Status (2026-11-23): `send_message` bez załączników rozpoznaje kwalifikowany identyfikator
wątku na domowym gatewayu bota i sprawdza dostęp dla bieżącej rozmowy.
Dostępność w kanałach określa [promocja wydań](release.md).

Status (2026-11-22): `read_thread` i `list_schedules` obsługują opcjonalny odczyt stron.
`message_delegating_bot` działa również w późniejszych turach wątku założonego przez bota.
Dostępność w kanałach określa [promocja wydań](release.md).

Status (2026-11-22): gateway udostępnia botom trwałe notatki na wszystkich ich workerach. Zakres narzędzi i
kontekstu zależy od nadawcy oraz odbiorcy tury. W web/desktop gradient kompozytora mieści się
w odstępie pod ostatnim wpisem i przechodzi pod paskiem przewijania.
Dostępność w kanałach określa [promocja wydań](release.md).

Status (2026-11-22): narzędzia bota dla Appearance obsługują dawne wartości domyślne.
Bieżący wygląd zapisuje klient.

Status (2026-11-21): gateway pomija rozumowanie Groka w podglądzie odpowiedzi
na żywo i w zapisywanej wiadomości bota.
Dostępność wydań według [release.md](release.md).

Status (2026-11-19): wyłączenie modułu Bots zatrzymuje pracę botów właściciela,
w tym tury na workerach, rutyny i dostarczanie przypomnień.
W web/desktop akcja Delete bot jest dostępna także dla aktywnych botów.
Usunięcie kończy pracę i odłącza źródła bota w tej samej transakcji co soft delete.
Prywatny czat pokazuje odbiór wiadomości ze Slacka. W webie i Desktopie przebiegi rutyn są w [historii rutyny](#historia-rutyny).
Na webie, desktopie i telefonie kolejne zdarzenia w historii można rozwijać i zwijać.
Panel Bots w web/desktop oznacza pracujące boty na przypiętych kafelkach i zwykłych wierszach.
Aktualizacja rozmowy zachowuje w panelu stan pracy i oczekującej zgody z podsumowania bota.
Mobilna rozmowa potwierdza odczyt najnowszych wiadomości i odświeża listę botów.
Aktualizacja (2026-11-24): w web/desktop **Connectors → Messaging** (wcześniej w Settings) zarządza kontami
wiadomości przy włączonym module Bots. Konta Slack User są w zakładce **Tool accounts**.
Zaimplementowano trwałe rozmowy botów przez Slack Socket Mode,
buforowanie, załączniki, formatowanie odpowiedzi, oznaczanie źródeł i przyznane narzędzia
w turach zewnętrznych. Konektor Slack umożliwia pobranie pliku po jego identyfikatorze.
Bot Codex może odczytać obraz z wiadomości lub konektora, jeśli jego model obsługuje obrazy.
W prywatnej rozmowie z właścicielem i w swoich rutynach bot może wysyłać jako Canopy na Slacku ze
stałą zgodą dla konkretnego konta i rozmowy Slack.
Wątek uruchomiony przez bota może przekazać mu pytanie w trakcie pracy przez
`message_delegating_bot`. Automatyczny zwrot wyniku sprawdza pochodzenie wejść obserwowanej tury.
Konfiguracja bota przenosi `service_tier` do `RunBotTurn`.
Historia w web/desktop korzysta z wirtualizacji i automatycznie dołącza
starsze strony podczas przewijania, zachowując pozycję czytania.
Kolejne wiadomości tekstowe w prywatnym czacie mogą dołączyć do trwającej tury bota.
Limit automatycznej wymiany wynosi 256 kroków; walidacja budżetu przed zgodą
i diagnostyka wyników narzędzi są zaimplementowane. Bot zlecający pracę lokalnej
turze dostaje powiadomienia o oczekujących pytaniach, prośbach o uprawnienia we własnej turze i zakończeniu tury.
Długie tytuły są skracane w tych powiadomieniach, aby zmieściły się w limicie wejścia bota.
`download_file` wysyła identyfikator klienta `Canopy-Bot` w nagłówku `User-Agent`.
Boty i rutyny mogą sprawdzić w opublikowanych changelogach Canopy wersję według numeru PR-a.
Usage w web/desktop pokazuje łączne zużycie botów oraz tokeny i koszty poszczególnych
botów, łącznie z turami ze Slacka i rutynami. Szczegóły: [usage.md](usage.md).
Dostępność nightly/beta/stable według [release.md](release.md).

## Materiały grupy

Przed wysłaniem wiadomości właściciel wybiera plik albo konkretne pola potwierdzenia. Wszyscy członkowie bieżącej epoki grupy są odbiorcami, także gdy właściciel adresuje pytanie do jednego bota. Dla pliku podgląd pokazuje nazwę, typ oraz liczbę bajtów. Dla potwierdzenia pokazuje dokładne wartości wybranych pól. Bot otrzymuje identyfikator publikacji przy wpisie. Narzędzie `read_room_material` czyta plik stronami do 24 KiB lub zwraca przyznane pola potwierdzenia.

Gateway sprawdza aktualny dostęp członków do źródła. Gdy plik lub potwierdzenie pochodzi z wątku projektowego, każdy odbiorca musi mieć dostęp do tego projektu. Pliki wymagają włączonej obsługi plików u wszystkich odbiorców. Potwierdzenie konektora wymaga uprawnień do konta u każdego członka. Materiał pochodzący z kanału komunikatora wymaga wspólnej trasy oraz uprawnień do autorów wiadomości źródłowych. Prywatne wiadomości komunikatora i pośrednie wyniki z łańcucha wywołań botów nie mają wspólnej trasy. Wpisanie identyfikatora źródła w tekście wiadomości nie udostępnia jego treści.

Po cofnięciu publikacji, zmianie wersji źródła lub utracie uprawnień gateway blokuje kolejne odczyty i publikację oczekującej odpowiedzi opartej na tym materiale. Sprawdza uprawnienia również przy oddawaniu wyniku narzędzia do strumienia workera. Treść doręczona wcześniej uczestnikom pozostaje ujawniona.

## Wyłączenie i wznowienie modułu Bots

Po wyłączeniu Bots gateway przerywa rozpoczęte tury, w tym pracę w rozmowach
zewnętrznych, rutyny i przygotowanie handoffu. Wygasza oczekujące zgody i pytania,
zachowuje historię prywatnej rozmowy oraz otrzymany fragment odpowiedzi. Zapisuje
przerwanie dla workera w trwałej kolejce. Worker offline dostaje je po połączeniu.
Spóźnione wyniki przerwanej tury nie uruchamiają dalszych działań.

Wiadomości przyjęte przed wyłączeniem, których bot jeszcze nie zaczął przetwarzać,
czekają w kolejce także po restarcie gatewaya. Po ponownym włączeniu bot przetwarza
je w dotychczasowej kolejności. Rozpoczęte tury pozostają przerwane. Rutyny cykliczne
wracają od najbliższego przyszłego terminu według ich strefy czasowej. Gateway pomija
zaległe wystąpienia i pozostawia ręcznie wstrzymane rutyny w pauzie. Jednorazowe
przypomnienie, którego termin minął w czasie wyłączenia, trafia do kolejki jeden raz,
o ile nadal jest aktywne. Anulowane przypomnienia pozostają anulowane.

## Aktywność w rozmowie z botem

Status (2026-12-20, kod źródłowy). Prywatny czat na webie, Desktopie, iOS i Androidzie
pokazuje aktywność nad polem wiadomości. **Working…** oznacza trwającą turę tego
czatu. **Typing…** pojawia się po odebraniu fragmentu strumieniowanej odpowiedzi.
Przy pytaniu lub zgodzie bota wiersz wskazuje, że potrzebna jest odpowiedź
użytkownika. Przy braku połączenia z wykonawcą pokazuje **Waiting for a worker**.

Przy pracy na pulpicie widać nazwę komputera z zatwierdzonej karty, np.
**Working on MacBook Pro**. Gdy bieżące narzędzie wskazuje aplikację, czat
pokazuje np. **Using MacBook Pro · Brave**. Na telefonie **Using Brave** pojawia się
nad nazwą komputera. Przy bezpośrednim dostępie **Stop reply** zatrzymuje
turę bota wraz z obsługą aplikacji, również po zwinięciu podglądu.
Jeśli bot zlecił zadanie w wątku, osobny przycisk **Stop task** zatrzymuje
tylko wskazaną turę wątku, także oczekującą w kolejce. Spóźniona decyzja
nie zatrzyma kolejnego zadania. Lista korzysta z tych samych
maksymalnie czterech źródeł co [podgląd](#panel-rozmowy).

**Waiting for a thread result** pojawia się przy innych potwierdzonych zleceniach
z trasą zwrotną na tym samym gatewayu, a obserwowana tura wątku nadal jest w toku
lub w kolejce. Ten status znika po zamknięciu obserwacji albo zakończeniu tej tury,
także gdy żaden wynik nie trafi do czatu. Gdy w rozmowie nie ma potwierdzonej
aktywności, wiersz jest pusty. Etykiety są ogólne i nie ujawniają szczegółów
narzędzi. Aktualne statusy pochodzą z prywatnego czatu, z pominięciem
rozmów zewnętrznych, wymian botów oraz rutyn.

## Aktywność zleconych wątków

Na liście Bots dotychczasowe **Working** opisuje turę samego bota. Osobny
sygnał, np. **2 threads working**, pokazuje pracę wątków tego bota. Oba sygnały
mogą wystąpić jednocześnie. W **Bot details → Delegated threads**
wybranie tytułu otwiera wątek. Panel pokazuje nazwę komputera dla zadań Desktop lub nazwę projektu dla pozostałych wątków, stan, a podczas pracy
także bieżące zadanie i postęp, jeśli agent udostępnia listę zadań.
Najpierw widać do trzech wątków. Można rozwinąć listę do 20, z pierwszeństwem dla
oczekujących na odpowiedź i pracujących. Starszy gateway przekazuje tylko liczniki.
Panel pomija pustą listę. Przy braku aktualnych danych lista botów pokazuje
**Threads unknown**, a szczegóły **Thread status unavailable**.

Gateway domu bota liczy wątki ze zapisanym powiązaniem z bezpośrednim
`start_thread` tego bota we wszystkich projektach. Wątki usunięte, zarchiwizowane,
potomkowie uruchomieni przez agenta i wątki, do których bot tylko pisał, nie wchodzą
do licznika. **Working** obejmuje tworzenie, rozpoczęcie i wykonywanie tury
bez blokującego pytania lub zgody. Wątek tylko zakolejkowany, oczekujący na
odpowiedź lub mający wyłącznie aktywne zadanie w tle nie jest liczony jako pracujący.
**Finished** obejmuje zakończenie udane, błąd lub przerwanie, gdy wątek nie ma
dalszej pracy w toku lub w kolejce. Wycofanie wiadomości z kolejki samo w sobie
nie kończy próby. Wznowiony wątek jest liczony według aktualnego stanu.
Podsumowania listy i aktualizacje overview niosą oba liczniki. Przy wyłączonym
module Threads interfejs pomija sekcję i sygnał. Przy nieaktualnym odczycie
listy z domu bota wartości są nieznane.

## Połączenie z wątkami

W webie i Desktopie tytuł wątku w zdarzeniu jest odnośnikiem przy lewej krawędzi wiadomości bota. W odnośniku widać logo lub inicjały projektu, a wątki **No project** mają przerywaną kwadratową ikonę. Obok tytułu znajduje się fragment odpowiedzi z tury, której dotyczy raport. Gdy raport nie zawiera odpowiedzi, widać treść zdarzenia, np. informację o zakończeniu lub prośbę o zgodę. Długi tytuł i tekst obok są skracane w tym samym wierszu. Dotyczy to też zapisanej historii i wątków na połączonych komputerach. Gdy moduł Threads jest wyłączony, zdarzenie wyświetla się jako tekst.

Bot korzysta z projektów, workspace’ów, wątków, ich ustawień, zgód i harmonogramów,
gdy właściciel ma włączone oba moduły. Gateway filtruje katalog przekazywany do modelu
i sprawdza aktualne ustawienia przy wywołaniu, również w rozpoczętej turze i po
wznowieniu. Bot zachowuje własne wiadomości, rutyny, przypomnienia i przyznane konektory.
Gdy włączony jest wyłącznie moduł Bots, `list_schedules` i `cancel_schedule` obsługują własne przypomnienia bota.

### Uprawnienia bota w różnych turach

Prywatne zadanie właściciela daje botowi ten sam dostęp do wątków, procedur, pamięci i pozostałych narzędzi
co wiadomość od właściciela w Canopy. Obejmuje to zaplanowane wystąpienie rutyny, przebieg wyzwalacza,
jednorazową pobudkę oraz kontynuację po wiadomości lub wyniku delegowanego wątku albo po decyzji na karcie.
Gateway ustala pochodzenie z zapisanej wiadomości i powiązań kolejnych tur z delegacją, rutyną, pobudką
lub kartą. Starsze wiadomości z połączonego komputera bez zapisanego powiązania oraz przebiegi,
których historię zdarzeń wyczyszczono przed aktualizacją, zachowują ograniczony dostęp.

W **Bot settings → Permissions** właściciel może włączyć **Use private chat permissions for outside requests**
dla wybranego bota. Przełącznik jest widoczny, gdy gateway bota obsługuje to ustawienie.
Wtedy dopuszczona wiadomość ze Slacka, Telegrama lub Discorda albo wiadomość od innego bota
może uruchomić te same działania co wiadomość właściciela. Wyniki, w tym informacje z dostępnych wątków
i pamięci bota, mogą trafić do rozmówcy zgodnie z trasą odpowiedzi. Ustawienie jest domyślnie wyłączone,
również dla wcześniej utworzonych botów. Przeniesienie bota na inny komputer wyłącza przełącznik. W tym stanie obowiązują zwykłe ograniczenia rozmów zewnętrznych
i wymian między botami. Prywatne uruchomienia właściciela mają opisane wyżej uprawnienia niezależnie od przełącznika.

Przy każdej akcji obowiązują aktualna konfiguracja bota, dostęp do projektu oraz reguły zgody dla narzędzia.
Na przykład po zakończeniu wątku bot może wywołać `archive_thread` na tych samych zasadach co na prośbę
w czacie. Pominięcie karty wymaga potwierdzenia, że bot utworzył wszystkie wątki objęte archiwizacją.
Filtr wyzwalacza decyduje, które zdarzenia uruchomią bota. W komunikatorze gateway nadal sprawdza
trasę i listę dopuszczonych nadawców. Odpowiedź wraca do odbiorcy wskazanego przez trasę lub delegację.
Odpowiedź do innego bota obsługuje tekst. Załącznik można wysłać do komunikatora przez skonfigurowane narzędzie publikacji.
Gdy dostęp do wątku wymagał rozszerzonych uprawnień, gateway przy dostarczaniu pytania, wyniku
lub wiadomości z tego wątku ponownie sprawdza uprawnienia bota. Dotyczy to również wątku
na połączonym komputerze. Gateway sprawdza uprawnienia także przed wysłaniem oczekującej odpowiedzi z tury, która skorzystała z prywatnego kontekstu.
Wynik ukrytej rutyny pozostaje w historii przebiegu. Do powiadomienia właściciela służy `message_user`.

### Dostęp do projektów

W **Bot settings → Permissions → Project access** właściciel wybiera wszystkie lub
wybrane projekty. Starsze boty domyślnie mają dostęp do wszystkich projektów,
które dopuszczają pozostałe reguły gatewaya. Pusta lista wybranych projektów
odbiera dostęp do wszystkich projektów. **No project** można wybrać osobno.
[Zadania w przeglądarce i na telefonie](#przeglądarka-i-urządzenia-w-czacie)
oraz [obsługa pulpitu](#dostęp-bota-do-pulpitu) działają również przy pustej liście.
Zgoda na te czynności nie zmienia dostępu do projektów.

Dom bota sprawdza zapisany zakres przed odczytem, przygotowaniem zgody oraz przy
wykonaniu akcji. Filtr obejmuje m.in. listy, bezpośrednie identyfikatory wątków i
ich interakcji, ustawienia projektu, harmonogramy i nowe dane dostarczane z
delegowanych wątków. Dostęp do historii wątku zależy również od pochodzenia delegacji.
Przy zawężeniu zakresu historia rozmowy zachowuje dane już udostępnione botowi.
Bot z wybranymi projektami odczytuje katalogi workspace’ów z `list_projects`.
Ogólne przeglądanie systemu plików workera przez `list_directory` wymaga trybu
**All projects**.

Jawna zmiana trafia w `UpdateBotRequest.project_scope`. Zwykły zapis ustawień,
w tym ze starszego klienta, zachowuje poprzedni wybór. Błędna zmiana jest
odrzucana, a uszkodzona zapisana wartość blokuje dostęp. Rozszerzenie zakresu
wymaga jawnego wyboru właściciela.

Narzędzia archiwizacji i planowane akcje na wątkach korzystają z tej samej
autoryzacji przed zgodą i w transakcji wykonania akcji. `archive_threads`
sprawdza każdy wątek na liście i odrzuca całą operację, jeśli któryś projekt jest
poza zakresem. Dodatkowe warunki, np. sprawdzenie założyciela wątku, należą do
danej akcji.

### Wysyłanie wiadomości do wątków projektu

**Bot settings → Permissions → Project access** pozwala botowi wysyłać wiadomości
tekstowe przez `queue` i `steer` do wątków dostępnych lokalnych projektów.
Dotyczy to również ustawienia **All projects**, wątków innego bota oraz izolowanych
tur po automatycznym raporcie. Gateway sprawdza rzeczywisty projekt celu przed
przygotowaniem zgody i ponownie w transakcji wysyłki. Cofnięcie dostępu blokuje
kolejne wysyłki, w tym akcje czekające na wykonanie po zgodzie właściciela.

Wiadomość do zarchiwizowanego wątku lokalnego wymaga najpierw jego przywrócenia.
Gateway sprawdza stan wątku przed pytaniem o zgodę i ponownie przy wysyłce.
Jeśli bieżąca tura może odczytać wątek, `send_message` informuje o archiwizacji.
Przy samym prawie do wysyłania tekstu w projekcie bot dostaje ogólną odmowę
bez informacji o stanie wątku. Przy odmowie odczytu `get_thread` i `read_thread`
informują o ograniczeniu bieżącej tury bez sugerowania, że trzeba założyć kolejny wątek.
Prywatna rutyna właściciela i wiadomość ze Slacka
mogą mieć [różne uprawnienia](#uprawnienia-bota-w-różnych-turach).

Przy wysyłce tekstu w ramach projektu osobny zakres odbiorców nie wymaga
dodatkowej zgody. Nadal obowiązują polityka zgód bota i globalny budżet kroków
łańcucha automatycznego. Przekazywanie załączników oraz wątki **No project**
zachowują dotychczasowe reguły zakresu delegacji i zgód.

Wysyłka między zakresami zwraca potwierdzenie akcji z `completion: "unavailable"`.
Gateway zachowuje pochodzenie wiadomości w wątku docelowym. Nadawca nie otrzymuje
pytań ani raportu z tej wysyłki. Dostęp do historii, plików i pamięci nadal wynika
z dotychczasowych reguł. Wysyłka do wątku na innym komputerze zachowuje walidację
po stronie komputera docelowego.

W wątku uruchomionym przez bota agent może wywołać `message_delegating_bot({text, attachment_paths?})`,
gdy potrzebuje przekazać pytanie, ustalenie lub wynik. Gateway ustala odbiorcę
na podstawie zapisanej relacji z botem, który założył wątek. Jeśli bieżąca tura
ma jednoznaczne źródło delegowania od tego bota, wiadomość trafia do źródłowej
rozmowy lub rutyny. Przy zgłoszeniu z komunikatora bot otrzymuje także adres źródłowy.
Może odpowiedzieć zgodnie z ustawieniem trasy lub jawnie wysłać wynik do innego
dostępnego celu. Wiadomość z późniejszej tury bez własnego źródła
delegowania trafia do prywatnego czatu bota.

Jeśli Canopy potwierdzi, że bot założył ten wątek z aktywnej rozmowy na Slacku,
bot może z takiego raportu przygotować tekstową odpowiedź przez
`post_slack_message` w dokładnie tym samym wątku Slacka. Dotyczy to między
innymi raportu po wznowieniu pracy albo po powiadomieniu z CI. Karta pokazuje
konto, kanał, wątek i pełną treść. Właściciel zatwierdza konkretną odpowiedź
także w trybie Full access, bo raport mógł zawierać dane z prywatnej tury.
Gateway ponownie sprawdza trasę przed wysyłką. [Bezpośrednia wysyłka w Slacku](connectors.md#bezpośrednia-wysyłka-w-slacku)

Opcjonalne `attachment_paths` wskazuje konkretne zwykłe pliki w przypiętym
workspace’ie wątku. Gateway sprawdza aktualną turę, właściciela, bota, moduły,
ustawienie **Files** i źródło rozmowy przed eksportem oraz przed zapisem. Odmawia,
gdy wejścia tury pochodzą z różnych zakresów odbiorców. Pliki przechodzą wspólną walidację i limity załączników
oraz limit eksportu workera 20 MiB na plik. Cała wiadomość z plikami jest
zatwierdzana atomowo. Kolejkuje nową turę bota, która może odczytać załączniki
przez ten sam potok co przy wiadomości użytkownika. W prywatnym czacie załączniki
pojawiają się przy wiadomości wątku. W turze komunikatora pozostają w jej
rozmowie i wymagają osobnego `send_attachment`, by trafić do zewnętrznej
odpowiedzi.

Wątek i bot mogą używać różnych workerów tego samego gatewaya. Wywołania do bota
na połączonym komputerze i powroty do rutyny przyjmują tekst. Automatyczny raport
końcowy nadal przesyła tekst. Galeria `show_images` i nagranie `show_video`
publikują w wątku. Aby dostarczyć plik do bota, agent jawnie wskazuje go w osobnej
wiadomości narzędziem `message_delegating_bot`.

Zwykły wpis agenta w trakcie pracy pozostaje w historii wątku. Bot obserwujący
turę dostaje jej wynik automatycznie. Przy pracy poza obserwowaną turą agent
używa narzędzia także wtedy, gdy bot ma dostać wynik. Jeśli agent wysłał już pytanie
narzędziem, w odpowiedzi końcowej podaje tylko nowe ustalenia. Jawna wiadomość
nie zmienia istniejącej obserwacji końca tury.

Przy powiadomieniach o pytaniu i wyniku gateway sprawdza dostęp obserwatora
do tury. We wspólnej rozmowie można z Canopy zlecić pracę w wątku,
a następnie zapytać o nią w Telegramie albo poprosić o przekazanie wyniku na Slacku.
Bot może odszukać i kontynuować swój wątek, o ile wciąż ma dostęp do jego
projektu. Gdy właściciel w prywatnym czacie poleci botowi uzupełnić przez
`steer` własną trwającą turę w lokalnym wątku, bot dostaje jeden raport
z jej zakończenia. Prywatny raport zawiera tekst wiadomości właściciela z tej
tury, w tym dostarczone sterowanie, i odpowiedź agenta. Raport nie zależy od
tego, czy do tej samej tury dołączyli subagenci właściciela. Gateway sprawdza,
czy zlecenie powstało w prywatnym czacie i należy do tego samego właściciela.
Reguły powrotu obejmują także odpowiedzi innego bota przekazane przez kartę
interakcji oraz wejścia z połączonych komputerów.
Pytania oraz pozostałe trasy nadal sprawdzają pochodzenie wejść. Wiadomość
i raport od bezpośredniego subagenta dziedziczą pochodzenie obserwowanej tury,
jeżeli ta uruchomiła subagenta w tym samym zakresie odbiorców, a wszystkie jego
tury i wiadomości sterujące do chwili odpowiedzi pochodziły wyłącznie z tej
obserwowanej tury, bez innych wejść ani treści z interakcji.

Powiadomienie o checkach PR dołączone do trwającej tury wątku lub jego
bezpośredniego subagenta zachowuje dotychczasowy zakres odbiorców. Gateway
potwierdza w `pr_check_notes`, że wysyła lub dostarczył tę notatkę przez
ten sam `steer` w tym samym wątku. Pozostałe wejścia sprawdza osobno.
Jeśli CI uruchomi osobną turę po zakończeniu pracy, obserwacja zleconej
tury jej nie obejmuje.

Powiadomienie watchdoga dołączone do trwającej tury pozwala nadal wysłać
`message_delegating_bot` i przekazać automatyczny raport końcowy. Gateway
sprawdza, czy każda notatka w tym samym `steer` pochodzi z wywołania
`create_watchdog` w tej turze i w tym wątku. Przy obserwacji przez `task_id`
również samo zadanie w tle musi pochodzić z tej tury. Te same zasady obowiązują
w wątku bezpośredniego subagenta. Jeśli choć jedna notatka pochodzi z innej
tury lub brakuje potwierdzenia jej pochodzenia, cała wiadomość podlega
zwykłej kontroli źródeł. Osobna tura uruchomiona przez watchdog nie dziedziczy
obserwacji zakończonej tury.

Właściciel może w prywatnym czacie polecić botowi obserwowanie wskazanego
lokalnego wątku przez `subscribe_thread`. Subskrypcja jest wyzwalaczem
`thread.turn_finished` i obejmuje wyniki zapisane od chwili jej włączenia.
Bot dostaje identyfikator tury, fragment wiadomości właściciela i odpowiedzi
agenta w danych wyzwalacza. Może przekazać wynik w Canopy przez `message_user`.
Jeżeli ma już prywatny raport z tej samej tury dzięki `start_thread` lub
`send_message`, dostaje jedno powiadomienie. Subskrypcja wymaga dostępu do
projektu i zwykłego lokalnego wątku właściciela. Gateway sprawdza ten dostęp
ponownie przy uruchomieniu bota. `unsubscribe_thread` zatrzymuje obserwowanie
bez archiwizowania wątku ani przerywania jego pracy. Subskrypcje są też widoczne
w `list_triggers` i w ustawieniach wyzwalaczy bota.
Jeśli właściciel cofnie dostęp bota do projektu, gateway usuwa objęte zmianą
subskrypcje i zatrzymuje ich oczekujące oraz trwające przebiegi. Aktywny bot
dostaje w prywatnym czacie informację, których wątków przestał słuchać.
Ponowne nadanie dostępu pozwala założyć nową subskrypcję.

Przy dostarczaniu wiadomości, pytania lub wyniku gateway sprawdza dostęp bota
do projektu źródłowego. W połączeniu między komputerami projekt wskazuje gateway
wątku. Zawężenie dostępu zatrzymuje nowe przekazania z wyłączonego projektu.
Pytania pozostają dostępne właścicielowi w wątku. Stała reguła zgody bota dla
konektora działa w wątku tylko w projekcie dostępnym temu botowi.

#### Wynik pracy kontynuowanej przez Claude

Status (2026-11-21): obserwacja lokalnej tury obejmuje powiązane wyniki natywnych
pobudek Claude po zadaniach w tle. Dostępność wydań według [release.md](release.md).

Obserwacja z `start_thread` lub `send_message` zostaje przy tym samym wywołaniu
i źródle, z którego bot zlecił pracę. Po udanej turze z rozpoznanym
zadaniem w tle gateway czeka na wynik natywnej pobudki Claude. Identyfikator
uruchomienia zadania w wyniku Claude musi pasować do zakończonego zadania,
które powstało podczas obserwowanej pracy. Jeżeli pobudka zaczyna kolejne takie
zadanie, obserwacja nadal trwa. Po rozstrzygnięciu zadań bot otrzymuje jeden
raport z ostatniej potwierdzonej tury. Wcześniejsze odpowiedzi zostają w wątku.
Stan oczekiwania, termin i zapis raportu przeżywają restart gatewaya.

Tura bez rozpoznanego zadania w tle oraz przerwana lub nieudana tura początkowa
kończą obserwację zwykłą ścieżką. Zadanie zakończone w trakcie tury może zostać
rozliczone w jej wyniku. Dla późniejszego zakończenia gateway czeka na zdarzenia
workera, również przy odtwarzaniu journala po rozłączeniu. Oczekiwanie trwa
najwyżej godzinę od zakończenia tury początkowej. Jeżeli zadanie zatrzymano, zabrakło potwierdzenia
pochodzenia albo inna tura przerwała ciąg pracy, raport wskazuje ostatni
potwierdzony wynik jako częściowy. Tura ze sterowaniem, odpowiedzią na pytanie
lub formularz albo zadaniem z innej pracy może zawierać cudzy kontekst, więc
gateway nie dołącza jej wyniku. Zmiana nie rozszerza obserwacji także wtedy, gdy
tura początkowa łączy różne źródła lub otrzymała odpowiedź na interakcję
zawierającą treść.

Zakres obejmuje lokalne pobudki `provider` z identyfikatorem uruchomienia
zadania najwyższego poziomu. Wznowienia z ponownie użytym identyfikatorem
zakończonego zadania wymagają osobnej obsługi cyklu życia zadania.
Harmonogramy, `agent_bus`, platformowe notatki `background_task` i pobudki bez
tego identyfikatora nie przedłużają obserwacji. Dotychczasowe notatki o zadaniach
pozostają dostępne w wątku. Pytania tury początkowej nadal docierają dotychczasową
trasą. Gdy Claude potwierdza pochodzenie pobudki dopiero w jej wyniku, odpowiedź
na interakcję w trakcie pobudki pozostaje w Canopy. Rozszerzenie tego zakresu
wymaga odrębnej decyzji i wiarygodnego pochodzenia wejścia w trakcie tury.

Przy wyłączeniu modułu gateway wygasza oczekujące zgody na działania bota w wątkach
i zamyka oczekujące obserwacje wyników i pytań, także między komputerami. Przy wyłączeniu samych botów
wątki zachowują historię, kontynuują rozpoczętą pracę i obsługują własne prośby o zgodę.
Bot traci dostęp do tych kart, a jego reguły zgód przestają automatycznie zatwierdzać
konektory w uruchomionych przez niego wątkach. Po ponownym włączeniu obu modułów można
ponownie delegować pracę.

Na połączonych komputerach oba gatewaye sprawdzają dostęp dla wiadomości, pytań
i raportów między botem i wątkiem. Szczegóły w [opisie szyny agentów](agent-bus.md).

## Przejęcie przeglądarki wątku

Przy zadaniu z komunikatora, np. ze Slacka, bot może otrzymać w `list_workers`
pole `automation_blocked` zamiast stanu Browser. Ograniczenie dotyczy wyboru
narzędzia przez bota w tej turze. Zwykły wątek projektu sprawdza własne
narzędzia oraz [loginy projektu](secrets.md#loginy-projektu). Odmowa wydania
pliku sekretu jest osobnym zdarzeniem. Jeśli test wymaga prywatnego logowania,
bot powinien wskazać właścicielowi w Canopy, który krok pozostał do sprawdzenia.
Właściciel może zlecić ten krok w prywatnym czacie z botem. Nie przekazuj
profilu przeglądarki, plików cookie ani hasła w rozmowie.

Jeśli logowanie, CAPTCHA lub koszyk wymagają otwartej sesji, bot zleca pracę przez
`start_thread` z `worker_id` i `required_agent_tool="browser"`. Agent otwiera stronę
w Canopy Browser. Gateway dodaje do takiego zadania instrukcję dla agenta.
Przed przekazaniem koszyka agent powinien pokazać sprzedawcę, zamówienie,
pełną kwotę z opłatami, walutę i warunki, w tym opłaty cykliczne.
Tylko właściciel płaci bezpośrednio u sprzedawcy lub w banku.

1. Na karcie w czacie wybierz **Take control**. Korzystaj wyłącznie z zaufanego
   workera. Sprawdź bieżącą witrynę i poczekaj na potwierdzenie przejęcia.
   Canopy wstrzymuje narzędzia Browser agenta.
2. Wykonaj prywatny krok. Przed wybraniem **Return control** zakończ lub wyczyść
   formularze. Po zwrocie agent może np. otworzyć statystyki i wyłączyć odnowienie,
   jeśli było to częścią zlecenia. Przy kolejnym prywatnym kroku, takim jak wpisanie
   kodu, w tym samym czacie może pojawić się następna karta przejęcia.
3. Zamknięcie podglądu lub utrata połączenia pozostawia narzędzia Browser
   wstrzymane. Otwórz ponownie tę samą kartę, aby zwrócić sterowanie i odpowiedzieć
   na prośbę. Ręczne przejęcie i zwrot w podglądzie Browser wątku pozwalają
   odblokować narzędzia bez odpowiedzi na kartę. Odrzucenie prośby również
   nie zwalnia już przejętej przeglądarki.

### Zakres izolacji

Nowe zlecenie z `required_agent_tool="browser"` wymaga workera podłączonego
do tego gatewaya, włączonego Browser i Codex CLI (profil natywny lub CLIProxyAPI).
O zgodności decyduje [kontrola izolacji](codex-adapter.md#izolacja-sesji-przeglądarki).
Przy tworzeniu lub wznawianiu sesji, przed logowaniem, worker sprawdza zestaw
narzędzi w próbnej turze tego samego procesu Codexa. Jednorazowy lokalny serwer
odbiera żądanie bez treści rozmowy. Próba nie wymaga odpowiedzi modelu.
Przed każdą turą worker sprawdza konfigurację, katalog modeli i oba serwery MCP.
Jeśli nie może potwierdzić izolacji, zatrzymuje zadanie.
W razie niepowodzenia instrukcja bota wymaga zgłoszenia przyczyny właścicielowi
i zabrania ponawiania zadania przez zwykły wątek, Desktop lub powłokę.

Gateway zapisuje ten tryb przy tworzeniu wątku. Przy kolejnych turach nadal
wymaga obsługi izolacji i przejęcia przez workera. Brak obsługi, brak dostępu
do Browser lub utrata historii sesji zatrzymuje pracę. Wątek przyjmuje tekst
i zachowuje wybrany model, instancję oraz identyfikator natywnej sesji Codexa.

Worker uruchamia osobny proces Codexa z prywatnym katalogiem roboczym i
`CODEX_HOME`. Model ma do dyspozycji nawigację HTTP(S), odczyt strony i obsługę
formularza w przeglądarce wątku, `ask_user` do przekazania sterowania
i tekstowy raport `message_delegating_bot`. Nie otrzymuje narzędzi do pracy
z plikami, wykonywania kodu, Desktop, Device, konektorów, sekretów ani delegacji.
Gateway i worker sprawdzają także argumenty, w tym sesję przeglądarki. Codex
pokazuje trzy standardowe funkcje obsługi zasobów MCP. Oba dopuszczone serwery
MCP nie udostępniają zasobów ani szablonów, co worker sprawdza przed turą.

Ograniczenia dotyczą narzędzi tej sesji w oficjalnym CLI. Nie izolują komputera,
sieci, innych procesów ani zwykłych wątków. Przejęcie przeglądarki w zwykłym
wątku nie zmienia jego uprawnień. Po zwrocie narzędzia Browser udostępniają
[filtrowany tekst i ograniczone działania](automation-tools.md#przejęcie-przeglądarki-przez-właściciela)
na widocznych elementach tej samej witryny.
Nie każda informacja widoczna na stronie jest rozpoznawalna jako poufna.

### Przekazanie sterowania i raport

Wątek zgłasza prośbę przez `ask_user` z `browser_handoff=true` i `wait=false`.
Podaje krótki cel bez adresu URL, danych karty ani prywatnych pól. Gateway
sprawdza źródło delegacji, zakres projektu i odbiorców tury. Do prywatnego
czatu trafia jedno zdarzenie powiązane z pierwotną turą bota, także gdy obserwacja
wyniku wątku już się zakończyła. Gateway pomija tę prośbę w `read_thread`
bota i w regułach `thread.needs_input`. Blokuje też odpowiedź oraz odrzucenie
przez `answer_interaction`.

Dopiero potwierdzony zwrot na karcie wznawia zadanie w bieżącej lub nowej turze.
Sam zwrot nie potwierdza płatności ani nie upoważnia do działania. Agent powinien
sprawdzić wynik u sprzedawcy, bez ponawiania niepewnej operacji, i przekazać
ustalenia przez `message_delegating_bot`. Zakończenie tury podczas oczekiwania
na właściciela nie wysyła automatycznego raportu końcowego. Po odrzuceniu
agent może zgłosić tę decyzję botowi w wiadomości tekstowej. Odrzucenie
nie daje podstawy do kolejnego przejęcia ani przekazania plików.

Gdy zwrot otwiera nową turę wątku, gateway wiąże jej raport z kartą,
potwierdzeniem właściciela, delegacją i konkretną rozmową bota. Sprawdza
ponownie dostęp do projektu i obu modułów. Dzięki temu bot może połączyć
wynik z poprawkami przekazanymi w czacie podczas przejęcia. Na czas tego
raportu Canopy wyłącza narzędzia bota i wyszukiwanie w sieci. Jeśli zabraknie
powiązania z kartą lub dostępu do projektu, raport nie uzyska kontekstu
prywatnej rozmowy.

## Sejf osobisty

W prywatnym czacie z lokalnym botem otwórz **Bot actions → Manage personal vault**
w webie lub Desktopie albo **Bot details → Manage vault** na telefonie. Wpisy
należą do właściciela. W tym samym miejscu możesz sprawdzić, które boty mają
dostęp, cofnąć uprawnienie albo usunąć wpis wraz z uprawnieniami.

1. Opisz zadanie. Bot może sprawdzić swoje uprawnienia przez `list_vault_grants`.
   Jeżeli ich brakuje, `request_vault_access` pokazuje kartę z nazwą bota, witryną,
   celem i polami. Wybierz pasujący wpis albo dodaj go w formularzu. Nie wklejaj
   hasła ani klucza API do rozmowy.
2. Zgoda obejmuje wskazanego bota, wpis, dokładny adres HTTPS (wraz z portem),
   czynność i pola. Obowiązuje do odwołania. Inny bot, dodatkowe pola lub inna
   witryna wymagają osobnego dostępu. Dotyczy to także trybu **Full access**.
3. Po decyzji gateway zapisuje kontynuację w tej samej transakcji. Powtórne
   kliknięcie nie wywoła drugiej odpowiedzi. Gateway sprawdza aktualność prośby
   przy decyzji i pobraniu z kolejki. Prośba wygasa po 30 minutach. **Stop**,
   archiwizacja, zmiana planu lub niepewność zatrzymują automatyczny powrót.
   Bot porównuje nową wiadomość z każdą wcześniejszą kartą przez
   `review_pending_requests`. Jeśli wszystkie późniejsze wiadomości dotyczą
   niezależnych spraw, karta może pozostać aktualna. Wyjątkiem jest płatność.
   Ocena związku tematów zależy częściowo od modelu.
4. [Wznowienie sesji](bots-harness.md#wznowienie-sesji) zachowuje wcześniejsze
   ustalenia. Bot może odczytać dozwolone statystyki lub rozpocząć jedno zlecone
   zadanie w przeglądarce z przyznanym loginem albo profilem. Sama prośba o zapisanie dostępu
   nie zleca logowania. Odmowa lub zgłoszenie płatności nie otwierają innych wpisów.
   **Sign-in allowed** potwierdza zapisanie zgody. Jeżeli Canopy nie może wznowić
   rozmowy, wyślij w tym czacie nową wiadomość z nazwą zadania i prośbą o użycie
   zapisanej zgody. Nie podawaj ponownie danych logowania.
5. Gdy zmienisz zdanie, wskaż zadanie do zatrzymania. Bot używa `cancel_delegation`
   z identyfikatorem wątku i tury. Oczekująca karta może zostać anulowana.
   Wysłanie żądania przerwania do workera nie potwierdza jeszcze zatrzymania.
   Wcześniejsze operacje pozostają w mocy. Przejęta przeglądarka pozostaje pod Twoją kontrolą.

| Zadanie | Co wykonuje Canopy |
|---|---|
| Odczyt statystyk Plausible | Przy włączonym dostępie do sieci gateway pobiera przez API liczbę odwiedzających i odsłon za 7 lub 30 dni. Bot otrzymuje liczby i okres. Dostęp dotyczy jednej domeny podanej w polu **Site ID**. |
| Logowanie | Nowa zgoda obejmuje wskazanego workera. Przy standardowym formularzu HTTPS bot może zalogować się i później użyć tej samej sesji. Złożone formularze, dodatkowe kody i CAPTCHA wymagają [przejęcia przeglądarki](#przejęcie-przeglądarki-wątku). Starszą zgodę na sam zapis trzeba cofnąć i przyznać dostęp ponownie. |
| Adres dostawy lub dane do faktury | Po osobnej zgodzie na wybranym workerze Canopy wpisuje udostępnione pola profilu osoby lub firmy do jednoznacznego formularza HTTPS. Przejmij przeglądarkę, sprawdź i wyślij formularz. Starszą zgodę na sam zapis trzeba cofnąć i przyznać dostęp ponownie. |
| Płatność | Bot używa `request_payment` tylko wtedy, gdy sprawdził, że publiczny link działa także w innej przeglądarce bez bieżącej sesji i jej plików cookie. Dla koszyka zależnego od sesji stosuje [przejęcie przeglądarki](#przejęcie-przeglądarki-wątku). `request_payment` tworzy kartę z odbiorcą, zamówieniem, kwotą, walutą, metodą, warunkami i adresem. Porównaj je z ofertą sprzedawcy. Jeśli się zgadzają, zapłać u sprzedawcy lub w banku. **Report payment** przekazuje botowi Twoją deklarację. Canopy nie sprawdza rozliczenia w banku. |

**History** w sejfie pokazuje także użycie danych innych botów właściciela.
Filtry obejmują wczytane strony. Udostępnienie danych przeglądarce pozostawia ślad
nawet po usunięciu wpisu. Samo udostępnienie nie potwierdza wysłania formularza.

Po restarcie workera, utracie Chrome lub wykryciu wygaśnięcia sesji bot może
[odzyskać logowanie](worker-config.md) w tym samym wątku. Najpierw sprawdza aktualny
stan. Jeśli właściciel przejął kontrolę albo wynik poprzedniej akcji jest niepewny,
potrzeba sprawdzenia przez właściciela. Kilka prób logowania mogłoby zablokować konto.

Żeby sprawdzić płatność lub rezerwację u usługodawcy, podaj w prywatnej wiadomości
nazwę [zgodnego konektora](secrets.md#potwierdzenia-płatności-i-rezerwacji-przez-konektor)
w cudzysłowie albo jego identyfikator oraz publiczny numer sprawy. Po zgłoszeniu
płatności bot może odczytać wynik z tego konta. Brak wyniku nie upoważnia do ponowienia.

Dla [konektorów](connectors.md) z obsługą operacji masowych bot może sprawdzić zakres
zmian przed wykonaniem. Dodatkowe zmiany wymagają decyzji także przy **Full access**.
Aby wznowić pracę, wskaż istniejące zadanie. Bot pobierze stan każdej pozycji,
pominie sukcesy i sprawdzi u usługodawcy pozycje o niepewnym wyniku.

Karta płatności nie obciąża rachunku. Każda płatność wymaga osobnej decyzji.
Zmiana oferty w tej samej turze wygasza wcześniejszą kartę. Odrzucenie płatności
zachowuje stałe uprawnienia. Canopy nie przechowuje pełnego numeru karty ani
kodu zabezpieczającego w sejfie. [Ochrona wartości i granice dostępu](secrets.md#sejf-osobisty-botów)

## Reakcje w prywatnym czacie

Właściciel może dodać do zapisanej wiadomości bota dowolne z sześciu emoji
(👍, ❤️, 😂, 🎉, 👀, 🙏). Ponowne wybranie emoji usuwa tę reakcję.
Reakcje widać pod wiadomością także po ponownym otwarciu rozmowy.
Bot może użyć narzędzia `react_to_message` wobec wiadomości właściciela,
np. potwierdzić ją kciukiem i zakończyć turę bez tekstu.

Gateway zapisuje zmianę reakcji właściciela i powiadomienie w jednej transakcji.
Powtórzenie żądania z tym samym stanem nie tworzy kolejnego powiadomienia.
Bot dostaje rodzaj zmiany, emoji, identyfikator i fragment swojej wiadomości.
Jeśli trwa prywatna tura obsługująca steer, gateway próbuje dostarczyć powiadomienie
w jej trakcie. W pozostałych przypadkach bot otrzymuje je w osobnej turze z kolejki.
Taka tura nie publikuje odpowiedzi w czacie. Zmiana reakcji przez bota aktualizuje
wiadomość właściciela bez uruchamiania kolejnej tury.

## Rozmowa głosowa z botem Codex

Menu [**Choose voice**](ui-api.md#tryb-głosowy) przy mikrofonie pojawia się dla
instancji Codex CLI od 0.164 do 0.173. Wybór jest wspólny dla botów Codex i wątków
Codexa na tym urządzeniu. Przy nowszej lub nieznanej wersji CLI bot używa
głosu domyślnego. Na telefonie przycisk mikrofonu otwiera wybór głosu, jeśli
bot go obsługuje. Wybierz głos i naciśnij **Start voice mode**. Przy głosie
domyślnym bez menu przycisk mikrofonu bezpośrednio rozpoczyna połączenie.
Wyjście z czatu lub przeniesienie aplikacji do tła kończy rozmowę.

Połączenie można rozpocząć, gdy bot jest wolny. Gateway sprawdza właściciela,
stan modułu Bots, konfigurację bota i dostępność jego instancji Codexa na
workerze z `codex_voice_v1`. Przy wyborze automatycznym obowiązują te same
preferencje co w czacie tekstowym. Po potwierdzeniu gotowości przez workera
gateway zapisuje wejście **Voice call** i kolejkuje jedną turę właściciela na
cały czas połączenia. Bot korzysta z historii, pamięci, narzędzi i reguł zgód
prywatnego czatu. Wiadomości tekstowe wysłane podczas połączenia czekają
w kolejce na swoją turę. Grupy i komunikatory nie mogą inicjować prywatnych połączeń.

Gateway zapisuje ukończone wypowiedzi właściciela i bota jako osobne wiadomości
w historii. Powtórzenie zdarzenia `bot_voice_transcript` z dziennika workera
nie powiela wiadomości. W trwałym poleceniu `RunBotTurn` połączenie wskazuje
wyłącznie `voice_session_id`. Dane negocjacji WebRTC przechodzą osobnym,
nietrwałym kanałem.

Po rozłączeniu gateway od razu blokuje start polecenia i czeka krótko na
ostatnie wypowiedzi i wynik tury. Po restarcie zamyka osieroconą turę przy
przejęciu jej dzierżawy. Zachowuje odebrane wypowiedzi i zwalnia kolejkę.
Kolejne połączenie wymaga nowego wywołania przez właściciela.

## Kanał głosowy Discorda

1. Zainstaluj bota na serwerze Discorda i połącz konto **Discord Bot** w **Connectors → Messaging**.
   Włącz **Message Content Intent**. Bot potrzebuje **View Channel**, **Connect** i **Speak**
   na zwykłym kanale głosowym. Sprawdź też uprawnienia samego kanału prywatnego.
2. W ustawieniach bota Codex otwórz **Messengers → Discord voice**. Wybierz **Link Discord user**.
   Skopiuj jednorazowe polecenie i w ciągu pięciu minut wyślij je w prywatnej wiadomości
   do właściwego bota Discorda. Jeśli Discord blokuje wiadomości prywatne, sprawdź ustawienia
   prywatności wspólnego serwera. Nie publikuj polecenia na kanale.
3. Sprawdź nazwę użytkownika w Canopy. Wybierz **Confirm link** tylko dla własnego konta.
   **Start over** unieważnia poprzednią próbę. Powiązanie dotyczy wszystkich botów Canopy
   używających tego samego konta Discord Bot. **Unlink** usuwa je i kończy aktywną rozmowę.
4. Wejdź na kanał głosowy. Poinformuj wszystkich, że osoby na kanale słyszą
   odpowiedzi bota i że Codex przetwarza głos i nazwę każdej osoby, która włączy
   udostępnianie. Zaproszenie bota włącza udostępnianie Twojego głosu na czas rozmowy.
   Możesz go zaprosić na kilka sposobów.
   - Na Discordzie użyj `/join-channel`. Na serwerze bot szuka Cię tylko na tym serwerze.
     W razie potrzeby wpisz nazwę bota Canopy w opcji `bot`. Odpowiedź widzisz tylko Ty.
   - Napisz do bota „Dołącz do mnie na Discordzie” w prywatnym czacie Canopy
     na komputerze bota lub w DM na Discordzie. Na kanale tekstowym Discorda
     dodaj wzmiankę o bocie na początku albo końcu prośby. Bot odpowie w DM.
   - W ustawieniach bota w Canopy sprawdź nazwę serwera i kanału. Przy kilku
     kanałach wybierz jeden i naciśnij **Join my channel**.
5. Każdy inny uczestnik może wysłać `canopy voice on` na czacie tego kanału głosowego
   lub w prywatnej wiadomości do bota w czasie rozmowy. Wysłanie `canopy voice off`
   zatrzymuje udostępnianie. Wyjście z kanału także cofa zgodę. Po powrocie lub przy
   kolejnej rozmowie trzeba ponownie ją wyrazić. Liczą się nowe wiadomości od użytkowników.
   Edycje, boty i webhooki nie mogą wyrazić zgody. Polecenia nie uruchamiają tury tekstowej.
6. Właściciel kończy rozmowę przyciskiem **Leave channel**, poleceniem `canopy voice off`
   albo wyjściem z kanału. Możesz zamknąć ustawienia lub kartę przeglądarki.
   Po ponownym otwarciu panel pokazuje też połączenie rozpoczęte na Discordzie.
   Gateway i worker muszą działać przez całą rozmowę.

Gateway rejestruje globalne polecenie `/join-channel` po nawiązaniu nowej sesji Discorda.
Aktualizuje polecenie o tej nazwie, pozostałe pozostawia bez zmian. Jeśli polecenia
nie widać, sprawdź zakres `applications.commands` i uprawnienie **Use Application Commands**.
Gdy polecenie nie wskazuje bota, gateway wybiera jedynego bota Codex. Przy kilku
wybiera jedynego z trasą na tym koncie. Jeśli nadal nie ma jednoznacznego wyboru,
poprosi o nazwę. Przy kilku możliwych kanałach lub kontach Discord Bot wybierz
konkretne połączenie w ustawieniach.

Gateway rozpoznaje samodzielne prośby po polsku (także bez polskich znaków)
i po angielsku, np. „Join me on Discord”. W Canopy obsługuje je bez wywoływania
modelu tekstowego. Zapisuje prośbę i wynik w czacie. Powtórzenie tego samego
`client_request_id` nie ponawia połączenia. Cytaty, załączniki, przekazane wiadomości,
edycje i polecenia z historii nie dają zgody. Na Discordzie gateway przyjmuje
tylko świeże zaproszenia od powiązanego użytkownika. Nie wysyła ich do kolejki
tekstowej ani nie wykonuje ponownie po wznowieniu połączenia.

Trasa wiadomości nie jest potrzebna. Aktualizacja zachowuje zapisane trasy, ale przed
pierwszą rozmową trzeba powiązać własne konto. Ani dodanie autora do trasy, ani obecność
na kanale nie oznacza zgody na głos. Udostępnienie głosu nie daje prawa do wysyłania
wiadomości do bota ani do korzystania z jego projektów.

Opcja wymaga dostępnego workera z obsługą głosu na Discordzie, włączonej instancji
Codexa i CLI od 0.177.4. Codex sprawdza dostęp do Realtime podczas łączenia.
Model bota obsługuje zaplecze rozmowy, a model głosowy dobiera Codex. Obsługa plików
audio w katalogu modeli nie określa dostępności Realtime. Canopy nie wymaga osobnego
klucza do transkrypcji ani syntezy. Obowiązują limity konta i ewentualne opłaty
dostawcy lub skonfigurowanego proxy.

Gateway potrzebuje ruchu UDP w obie strony i publicznego adresu IPv4 usługi WebRTC.
Discord przydziela host serwera głosowego, czasem także port i ścieżkę.
Gateway sprawdza nazwę hosta i port przed otwarciem WebSocketu. Dla subdomen
`discord.media` dopuszcza też jeden segment ścieżki złożony z 1–20 cyfr
i przekazuje go bez zmian do biblioteki głosowej. Przy przejściowym
`endpoint: null` gateway odłącza poprzedni transport i czeka na przydział nowego.
Obsługuje DAVE z transportem AES-GCM lub XChaCha20-Poly1305. Przed uzyskaniem
kluczy nie przekazuje dźwięku. Nie przechodzi na płatne API mowy.

Gateway obsługuje jedną rozmowę na konto Discord Bot. Wejście innych osób
nie kończy rozmowy. Przeniesienie bota lub utrata sesji kończy połączenie.
Co 4 s gateway sprawdza powiązanie właściciela, konto, konfigurację bota i workera.
Po rozłączeniu trzeba ponownie uruchomić rozmowę.

Bot zna swoją nazwę, serwer i kanał. Gateway przekazuje Codexowi wyłącznie nazwy
i tymczasowe oznaczenia osób udostępniających głos (do 20 w zestawieniu).
Miksuje maksymalnie osiem osób mówiących jednocześnie. Przy wycofaniu zgody
usuwa oczekujące pakiety i stan dekodera tej osoby. Dane już przekazane podczas
udostępniania mogą pozostawać w kontekście do końca rozmowy. Przy opóźnieniu lub
nakładaniu głosów model może pomylić autorów. Głos nie potwierdza tożsamości ani
zgody na działanie. [Osobna sesja Codexa](bots-harness.md#rozmowa-głosowa) nie
dostaje prywatnej historii, instrukcji ani narzędzi bota. Canopy nie utrwala
nagrania ani transkryptu tej rozmowy.

#### Diagnostyka połączenia

Sprawdź log gatewaya obsługującego konto Discord Bot. Wpisy `discord-voice:`
podają etap, uzgodniony tryb transportu i miejsce błędu lub przekroczenia czasu.
Nie zawierają adresów, kluczy, tokenów, danych uczestników ani próbek audio.

| Etap | Co sprawdzić |
|---|---|
| `offer`, `codex`, `webrtc` | Przygotowanie i zestawienie połączenia głosowego z Codexem |
| `codecs`, `send` | Wersję gatewaya i połączenie z kontem bota |
| `join`, `state`, `moved` | Potwierdzenie obecności bota, uprawnienia i limit osób na kanale |
| `server`, `endpoint` | Przydział i poprawność adresu serwera głosowego |
| `websocket`, `identify` | Dostęp gatewaya do serwera i potwierdzenie sesji |
| `udp`, `protocol`, `cipher` | Ruch UDP, wybór transportu i szyfrowania |
| `dave`, `audio` | Zestawienie kluczy grupy i utrzymanie szyfrowanej rozmowy |

Wpis `failed=endpoint` oznacza odrzucenie danych z `VOICE_SERVER_UPDATE`
przed otwarciem WebSocketu dla tego przydziału. Pole `reason` wskazuje
niezgodność serwera Discorda (`guild`), brak lub niewłaściwy typ pola adresu
(`format`), brak prawidłowego pola tokenu (`credential`) albo odrzucenie
hosta, portu lub ścieżki (`host`, `port`, `route`). Starszy wpis bez
`reason` nie pozwala rozróżnić tych przyczyn.

## Kolejne wiadomości w prywatnym czacie

W web/desktop i mobile podczas odpowiedzi można wysłać kolejną wiadomość
i niezależnie zatrzymać odpowiedź. `SendBotMessage` zapisuje wiadomość i klucz
idempotencji przed próbą dostarczenia. Zwykły tekst wysłany podczas aktywnej
tury rozpoczętej przez właściciela w tym czacie może dołączyć do niej przez
`SteerBotTurn`. Dopiero `bot_steer_applied` dołącza zapisaną wiadomość do historii
tej tury i usuwa ją z kolejki. Zachowuje identyfikator, treść i pozycję wiadomości
w widocznym czacie.

Bez aktywnej tury właściciela, po odrzuceniu przez worker lub w przypadku
załączników, cytatów i wzmianek wiadomość czeka na następną turę. Czeka również,
jeśli zapis zmiany modelu uruchomił [przekazanie kontekstu](#zmiana-modelu--ukryte-przekazanie-kontekstu),
które wciąż jest w kolejce lub w toku. Dotyczy to także Groka i starszych workerów
bez `bot_steer_v1`. Niepotwierdzone dostarczenie
zostawia wiadomość w kolejce z informacją dla modelu, by nie powtarzał ukończonych
działań. Gateway nigdy nie ponawia nietrwałej komendy po utracie łącza lub restarcie.
Gdy właściciel pisze w Canopy podczas tury rozpoczętej w komunikatorze,
wiadomość czeka na własną turę we wspólnej rozmowie. Gateway zachowuje w ten
sposób nadawcę, uprawnienia i adres domyślnej odpowiedzi. Osobno obsługuje
rutyny, handoff i wymiany między botami.

## Rozmowy przez komunikatory

### Wspólna rozmowa i adres odpowiedzi

W Canopy właściciel widzi swoje wiadomości, wypowiedzi przyjęte ze Slacka,
Telegrama i Discorda oraz odpowiedzi bota. Przy wiadomości z komunikatora
widać jej nadawcę i źródło, a przy wysłanej odpowiedzi miejsce dostarczenia.
Może napisać w aplikacji, kontynuować ten sam temat w grupie i wrócić do Canopy.
Kolejka bota obsługuje tury po kolei także wtedy, gdy wiadomości nadejdą
jednocześnie. Bot ma kontekst wcześniejszych wypowiedzi z tych miejsc. Uczestnik
komunikatora widzi wiadomości wysłane do rozmowy, do której ma dostęp.

W webie, Desktopie, na iOS i Androidzie przychodzący wpis z komunikatora
pokazuje ikonę, autora i początek treści. Po rozwinięciu widać źródło,
np. „From Telegram”, oraz nadawcę, konto i kanał, np. „Ana Ruiz · Studio · #general”.
Prywatna rozmowa ma oznaczenie „Direct message”. Jeśli brakuje nazwy osoby
lub kanału, pozostaje odpowiedni identyfikator.

Kolejne potwierdzone wysyłki do tego samego miejsca mają jeden nagłówek
z ikoną, nazwą komunikatora, kontem i datą, np. „Sent to Slack as Canopy”.
Grupę kończy zmiana dnia według zegara urządzenia, konta, kanału, odbiorcy
lub wątku, inny wpis w rozmowie albo granica nieprzeczytanych wiadomości.
Dłuższa przerwa w tym samym dniu nie rozdziela grupy. Każda publikacja
ma własny wiersz z początkiem treści i godziną wysyłki. Przy nagłówku wersji
podgląd pomija końcową datę z godziną i strefą czasową. Przy wysyłce bez
tekstu podaje liczbę załączników lub linków.

Kliknięcie lub dotknięcie wiersza odsłania pełną treść, konto, miejsce
dostarczenia i załączniki. **Allowed by rule** rozwija nazwę reguły
z odnośnikiem do jej ustawień. Wpis o automatycznej zgodzie przechodzi
do szczegółów tylko po [powiązaniu z konkretną wysyłką](ui-api.md#aktywność-w-rozmowie).
Oczekujące prośby i błędy są widoczne osobno. Przy braku potwierdzenia celu
klient pozostawia osobną kartę wiadomości i dotychczasowy wpis o zgodzie.
Wyszukiwanie w przeglądarce rozwija pasujący wpis. Stan rozwinięcia
wiadomości przetrwa przewinięcie listy. Prywatne powiadomienie wysłane
do właściciela w Canopy nadal ma formę dymku.

Telegram przekazuje tytuł czatu i nazwę autora. Discord podaje pseudonim na serwerze,
nazwę wyświetlaną lub login oraz nazwę kanału nadrzędnego dla wątków. Po zapisaniu
wiadomości ze Slacka gateway odczytuje profil i nazwę kanału w tle przez
`users.info` i `conversations.info`. Wymaga to odpowiednio `users:read` oraz
`channels:read` lub `groups:read`. Brak tych uprawnień nie wstrzymuje odbioru.
Gateway zapisuje [nazwy lokalnie](data-model.md). Po ponownym odczycie historii
może je pokazać także przy starszych wiadomościach z tego samego kanału.
Uprawnienia i adresy odpowiedzi nadal wynikają z identyfikatorów.

Na wiadomość z aplikacji bot odpowiada w Canopy. Przy trasie `reply`
odpowiada w źródłowym kanale, wątku lub DM komunikatora. Przy trasie `notify`
przekazuje wybrane podsumowanie właścicielowi w Canopy. Można też wskazać inny
cel, np. dołączyć PDF w Canopy i poprosić „wyślij ten raport na kanał
zespołu w Telegramie”. `list_messenger_destinations` zwraca dostępne cele tego bota.
Lista obejmuje kanały z aktywnych subskrypcji i otwarte DM, w których
dopuszczony uczestnik napisał do bota i wciąż obowiązuje odbiór wiadomości
prywatnych. Bot wybiera konto i adres, a potem wywołuje `post_slack_message`,
`post_telegram_message` lub `post_discord_message`. Narzędzia przyjmują
`account_id` i `channel`. Bot może wysłać tekst w polu `message`, same pliki
przez `attachment_ids` lub oba razem. Bez `reply_to` publikuje nowy wpis.
Przy odpowiedzi na Slacku `reply_to` oznacza znacznik czasu
pierwszego wpisu wątku. Na Telegramie i Discordzie wskazuje identyfikator
wiadomości w docelowym czacie. Bot wysyła taką odpowiedź wyłącznie pod
wskazaną wiadomością, również gdy zawiera ona sam załącznik.

Bot z włączonym **Files** może użyć identyfikatora pliku z bieżącej wiadomości
lub odnaleźć wcześniej udostępniony załącznik przez `list_attachments`.
Każda bezpośrednia wysyłka wymaga zgody właściciela na daną akcję lub reguły
dla wskazanego konta i rozmowy. Karta zgody wymienia nazwy, typy i rozmiary
proponowanych plików. Obowiązują limity właściciela i limit jednej wysyłki
do 10 plików o łącznym rozmiarze do 50 MiB, a dla Discorda do 10 MiB.
Gateway ponownie sprawdza uprawnienia źródła, adres docelowy i dostęp do
wybranych plików przy rozpoczęciu wysyłki. Na Discordzie publikuje tekst
do 2000 znaków i wybrane pliki w jednym żądaniu multipart.

Po potwierdzeniu całej wysyłki właściciel widzi załączniki przy wysłanej
wiadomości w Canopy. Jeśli np. komunikator potwierdzi tylko jeden z dwóch
plików, narzędzie zgłasza niepewne doręczenie. Gateway nie ponawia wysyłki
automatycznie. Przed kolejną próbą należy sprawdzić wiadomości w docelowej rozmowie.

Z tury komunikatora oraz potwierdzonej kontynuacji zleconej z niego pracy bot
może wysłać prywatną wiadomość właścicielowi w Canopy przez `message_user`.
Na przykład na prośbę „prześlij mi ten PDF do Canopy” podaje
`attachment_ids` z dostępnej wiadomości. Może dołączyć opis w polu `text`,
wysłać sam plik lub wysłać sam tekst. Odbiorcą jest właściciel bota.
Każde osobne wywołanie może dostarczyć kolejną wiadomość. Ponowienie tego samego
wywołania po przerwie w połączeniu zachowuje jedno doręczenie. Gdy wiadomość
dotarła już do wskazanego celu i źródło nie potrzebuje osobnej odpowiedzi,
bot może zakończyć turę przez `skip_slack_reply`. Jeśli zamiast tego zakończy
turę tym samym tekstem, gateway pomija drugą wysyłkę do tego samego czatu
i wątku. Osobną odpowiedź na inną wiadomość oraz załączone pliki dostarcza
zgodnie z wybranym adresem.

Gateway ustala uprawnienia z zapisanej tury, konta i subskrypcji. Dopuszczony
autor wiadomości w komunikatorze może poprosić bota o działanie w przyznanym
zakresie. Właściciel zarządza kontami, ustawieniami i nasłuchiwaniem w Canopy oraz wybiera zakres działań dostępny dla rozmówców danego bota.
Gateway osobno sprawdza prawo do odczytu notatek i użycia plików.

### Edycja wiadomości i postęp pracy

Gdy bot ma pokazywać postęp, wywołuje `post_slack_message`, `post_telegram_message`
lub `post_discord_message` z nagłówkiem w `message` i listą w `tasks`. Samo rozpoczęcie
pracy nie publikuje statusu. Poniższy przykład dotyczy Slacka.

```json
{
  "account_id": "43ad76ec-99a2-4257-8fd2-f3b7c8eeb40d",
  "channel": "CTEAM",
  "message": "Sprawdzam",
  "tasks": ["Odtworzyć błąd", "Sprawdzić poprawkę"]
}
```

Nagłówek i każda z 1–20 pozycji zajmują po jednym wierszu do 200 znaków.
Cały wpis musi zmieścić się w limicie komunikatora. Po potwierdzeniu bot dostaje
`message_id` i `version` równą 1. Do `edit_slack_message`, `edit_telegram_message`
lub `edit_discord_message` przekazuje ten sam adres, identyfikator wpisu, ostatnią
wersję i tylko zmienione pozycje. Numeracja zaczyna się od 1.

```json
{
  "account_id": "43ad76ec-99a2-4257-8fd2-f3b7c8eeb40d",
  "channel": "CTEAM",
  "message_id": "1700000000.000012",
  "expected_version": 1,
  "updates": [{"item": 1, "status": "completed"}, {"item": 2, "status": "in_progress"}]
}
```

Gateway składa wiadomość z zapisanej treści, oblicza licznik i edytuje ten sam wpis.
Po tej zmianie zwraca wersję 2. W rozmowie pozostaje jeden wpis z aktualnym stanem zadań.

```text
Sprawdzam · 1/2
✅ Odtworzyć błąd
⏳ Sprawdzić poprawkę
```

Pozycja może czekać (`pending`), być w toku (`in_progress`), zakończona
(`completed`) lub zablokowana (`blocked`). W poście z listą można zmieniać
wyłącznie stany pozycji. Bot wysyła wynik w nowej wiadomości. W trasie `reply`
gateway dostarcza odpowiedź końcową nawet wtedy, gdy jest identyczna z nagłówkiem listy.

W zwykłym poście tekstowym bot może na przykład przesunąć termin z piątku na środę.
Zamiast `updates` podaje wtedy pola `"find": "w piątek"` i `"replace": "w środę"`.
Szukany fragment musi wystąpić dokładnie raz.
Edycja obejmuje własne potwierdzone posty z tej rozmowy, wysłane tym samym
narzędziem publikacji. Właściciel może też prywatnie zlecić botowi korektę
jego ogłoszenia z rutyny. Poza zakresem są posty z plikami, automatyczne
odpowiedzi końcowe i jednorazowe odpowiedzi z prywatnego raportu do wątku Slacka.

Zgoda na publikowanie nie obejmuje edycji. Karta pokazuje proponowaną treść.
Przy aktualizacji listy **Always allow** pozwala zezwolić wyłącznie na zmiany
stanów zadań albo na wszystkie edycje własnych postów tego bota na danym koncie
i kanale. Bez pasującej reguły bot potrzebuje zgody na każdą zmianę,
chyba że ma **Full access**. Gateway sprawdza aktualny dostęp i [wersję wpisu](data-model.md#edycja-postów-w-komunikatorach).
Po utracie potwierdzenia blokuje kolejne zmiany tego wpisu. Sprawdź wtedy rozmowę
w komunikatorze. Wersja uwzględnia tylko edycje wykonane przez Canopy.

### Odbiór i kolejka wiadomości

Przy aktywnych kontach co 250 ms gateway jednym zapytaniem sprawdza rozmowy z buforem wiadomości,
niepotwierdzone próby przekazania wiadomości do zakończonych tur i konta
z odpowiedziami gotowymi do wysłania. Limit 100 rozmów w przebiegu nie obejmuje
wysyłki odpowiedzi. Gateway budzi kolejkę botów tylko wtedy, gdy zapisał nową turę.
Aktualizacje trwających tur przekazuje bezpośrednio do workera.

Po nawiązaniu połączenia i przy odświeżaniu kont (co 5 s lub po zmianie ustawień)
gateway sprawdza również wysyłki przerwane w poprzedniej sesji. Dzięki temu
odzyskuje ich stan także przy pustej kolejce odpowiedzi. Przed dostarczeniem
ponownie sprawdza właściciela, konto i trasę.

Konta komunikatorów mają dostawcę `slack`, `telegram` albo `discord`. Adapter dostawcy
(`apps/gateway/src/messengers/provider.ts`) sprawdza konto, odbiera wiadomości
i wysyła odpowiedź. O ponowieniu decyduje kolejka w gatewayu. Trasy, rozmowy, bufor, outbox
i zgody są wspólne. Identyfikatory kanałów i użytkowników są natywne dla dostawcy;
rozmowa zapisuje, czy jest wiadomością prywatną (`direct`).

Konta Slack Bot w Connectors → Messaging obsługują wiadomości przez Socket Mode. Jedna
instalacja w workspace ma wiele tras do botów. Można użyć niezależnej aplikacji
z tokenem bota lub aplikacji Slack User z osobną zgodą OAuth bota. Gateway
odnawia rotowane tokeny współdzielonej aplikacji. App-level token, bot token i refresh token są
szyfrowane; listy, protobuf, worker i model ich nie otrzymują. Gateway weryfikuje
zgodność aplikacji i workspace przed odbiorem. Gateway odnawia dzierżawę konta
w bazie. Nowy token dzierżawy odcina poprzedni proces także po restarcie.
Wyłączenie lub usunięcie powiązanego connectora albo zmiana client ID blokują
źródło także dla aktywnej tury i outboxa. Szczegóły konfiguracji i odnawiania:
[connectors.md](connectors.md#slack-jako-komunikator-bota).

Właściciel wybiera dla każdej pary bot–konto listę kanałów, obowiązkową listę
użytkowników, wiadomości prywatne, wzmianki i obserwowanie oraz sposób dostarczenia
wyniku: odpowiedź w Slack albo celową notkę w prywatnej rozmowie bota. Pusta lista
użytkowników nie otwiera dostępu wszystkim. Trasa nie odpowiada na autorów spoza
listy, również we wcześniej otwartej rozmowie. Jeden kanał lub DM ma najwyżej jedną
trasę odpowiadającą; niezależne trasy obserwujące mogą wysyłać właścicielowi notki.
Dodatkowe instrukcje trasy uzupełniają personę bota. Usunięcie trasy/konta odcina
odbiór i wysyłkę z tej trasy.
Usunięcie kanału blokuje również odpowiedź już działającej tury i odbiór z outboxa;
wiadomości oczekujące od odebranego autora nie wracają po ponownym dodaniu go do listy.

Odpowiedź na wzmiankę w głównym kanale trafia do wątku tej wiadomości. Kolejne
fragmenty tego samego autora bez wzmianki w głównym kanale dołączają do otwartego
kontekstu; jawne odpowiedzi w tym wątku trafiają do tej samej rozmowy. Nowa wzmianka
w kanale otwiera kolejny wątek na Slacku. Gateway osobno adresuje odpowiedzi
w kanale głównym, jego wątkach i wiadomościach prywatnych. Otwarcie kontekstu
trwa 5 minut od ostatniej przyjętej wiadomości oraz przez czas aktywnej tury.

Gateway porządkuje wiadomości czekające w buforze Slacka według znacznika
`ts` oryginalnej wiadomości. W tej kolejności przekazuje je botowi i zapisuje
w historii czatu właściciela.
Przy obserwacji kanału z odpowiedziami w wątkach gateway wybiera najstarszą
oczekującą wiadomość spośród rozmów rozpoczętych w kanale głównym. Dołącza
do niej kolejne wiadomości tylko do chwili zmiany wątku odpowiedzi.
Jeśli między wypowiedziami jednej osoby odezwie się druga, bot dostanie
trzy osobne partie. Gdy środkowa czeka na upływ minutowego limitu, ostatnia
też czeka. Inne kanały mają niezależne bufory. Gateway nie zmienia kolejności
już przekazanych partii po spóźnionym zdarzeniu ze Slacka.
[Wspólny kontekst kanału](#wspólny-kontekst-kanału-slack) może zawierać
wiadomości, które wciąż czekają w buforze.

Wiadomości, autorzy, identyfikatory i kolejność odbioru są trwałe. Gateway usuwa
duplikaty zarówno po identyfikatorze zdarzenia, jak i po wiadomości w rozmowie
(`message` i `app_mention` mogą opisywać tę samą wiadomość). Zegar odbioru gatewaya,
a nie czas klienta Slack, steruje buforem: rozmowa czeka 3 s ciszy, najwyżej 10 s;
obserwator 10 s ciszy, najwyżej 30 s. Obserwacja rozpoczyna nowe tury nie częściej
niż co 60 s w danej rozmowie. Limit nie opóźnia uzupełniania aktywnej tury
tej samej rozmowy. W obserwowanych rozmowach rozpoczętych w kanale głównym
gateway czeka na potwierdzenie aktualizacji, zanim przekaże dalsze wiadomości.
Jeśli w kolejce jest już tura dla innego wątku tej samej grupy rozmów,
późniejsza wiadomość poczeka na osobną turę.

Partia zawiera najwyżej 40 fragmentów i 32 kB wejścia. Długie wiadomości dzielą się
na oznaczone części; pełna treść pozostaje w bazie, a dalsze części trafiają do
kolejnych partii. Edycje aktualizują wyłącznie nieprzetworzone wiadomości z zachowaniem
kolejności; usunięcia wycofują nieprzetworzone części. Nie powtarzają wykonanych działań.

Kolejka serializuje pracę całego bota. Gotowa partia uruchamia turę z trwałym UUID
źródła albo trafia przez pojedynczy, nietrwały `steer_bot_turn` do działającej tury
z tego samego źródła. Tylko zapisane w journalu `bot_steer_applied` potwierdza
zużycie wejścia; odrzucone wejście czeka na kolejną turę. Nieznany wynik po restarcie
nie powoduje ponowienia komendy steer. Po zakończeniu tury niepotwierdzone teksty
wracają jako kolejna partia z informacją o niepewnym dostarczeniu i zakazem
powtarzania już ukończonych działań.

Czat w Canopy pokazuje wypowiedzi przekazane botowi i jego odpowiedzi.
Potwierdzony post do innego celu ma etykietę adresata. Przy odmowie dostawcy
lub utracie potwierdzenia narzędzie zwraca botowi stan wysyłki. W czasie pracy
wiersz pod rozmową pokazuje pisanie, używanie narzędzia lub oczekiwanie na decyzję.

Na pytanie właściciela o to, jak Canopy obsłużyło wiadomość w Messages, bot może użyć
`read_messenger_history`. Bez identyfikatora tury dostaje metadane maksymalnie
10 najnowszych tur własnych aktywnych subskrypcji, z opcjonalnym filtrem kanału
lub wątku Slack. Widzi osobno stan tury, stan wysyłki odpowiedzi przez outbox
oraz zapisany kod i źródło błędu. Po wybraniu tury może przeczytać fragmenty
ostatnich ośmiu wpisów w kolejności rozmowy (do 4096 znaków na wpis), w tym
wiadomości przyjęte w trakcie pracy oraz odpowiedź lub komunikat błędu.
Wynik oznacza skrócone wpisy i pominięte starsze wpisy. Gateway sprawdza
pochodzenie tury, uprawnienia bota i aktualny dostęp do rozmowy.
Odczyt działa także dla historii zapisanej przed dodaniem narzędzia.

Bot korzysta ze wspólnej historii wypowiedzi oraz ze swoich grantów konektorów
i narzędzi pracy, w tym `start_thread`. Prompt wskazuje bieżące konto,
kanał i wątek. Instrukcje zapisanej subskrypcji pochodzą od właściciela.

Gateway nadal egzekwuje politykę zgód i reguły Allowed actions; odwołanie grantu
lub wyłączenie źródła blokuje nowe wywołania również w aktywnej turze.
Bot może użyć przyznanego narzędzia, gdy prośba autora mieści się w zadaniu
określonym przez właściciela. Gateway nie utożsamia konta komunikatora z
właścicielem Canopy. Jeśli działanie wymaga zgody, gateway kieruje ją do właściciela.
Domyślnie gateway pomija w katalogu tury zewnętrznej narzędzia administracyjne, np. zmianę
rutyn i subskrypcji, i odrzuca ich bezpośrednie wywołanie. Właściciel może rozszerzyć uprawnienia
takiej tury w konfiguracji bota. [Uprawnienia bota w różnych turach](#uprawnienia-bota-w-różnych-turach)
Świadome zgody i pytania `ask_user` pojawiają się wyłącznie
w prywatnej rozmowie właściciela, z opisem konta/kanału/wątku zadania zewnętrznego,
bez surowej historii kanału. Odpowiedź właściciela wraca do tej tury; pytania,
karty, odpowiedzi i szczegóły grantów nie są automatycznie wysyłane do Slacka.
O wyjaśnienia od autora wiadomości bot pyta zwykłą odpowiedzią w kanale.
Wątek zlecony przez bota zwraca mu pytania, aktualizacje i wynik pracy.
Bot dostarcza odpowiedź na wybraną trasę. Slack obsługuje tekst sformatowany
z Markdowna i jawne wzmianki o osobach w składni `<@USER_ID>`. Trasa „Notify
me” prosi o zwięzłe podsumowanie, gdy coś wymaga uwagi właściciela.

W obu trybach bot ocenia według instrukcji właściciela, czy trzeba coś wysłać.
Może wykonać potrzebne działania i zakończyć turę bez wiadomości. Wywołanie
`skip_slack_reply` trwale zapisuje decyzję dla tej tury. Tekst wygenerowany przez
model w tej turze pomija się przy zapisie odpowiedzi i dostarczeniu. Pusty wynik
również nie trafia do wysyłki. Historia pokazuje ukończoną turę bez stanu dostarczenia.

Zakończenie tury z odpowiedzią do komunikatora zapisuje ją w outboxie w tej
samej transakcji co wynik tury. Bezpośrednio przed wysyłką nadawca blokuje
wiersz konta i ponownie sprawdza trasę oraz uprawnienia autorów wiadomości,
które weszły do tury. Cofnięcie dostępu, gdy odpowiedź czekała w kolejce,
zatrzymuje jej wysyłkę. Nadawca zajmuje z kolejki konta jedną odpowiedź naraz,
dopiero gdy przychodzi jej kolej. Oznacza wpis jako wysyłany przed rozpoczęciem
żądania i zwalnia blokady przed oczekiwaniem na wynik. Potwierdzony błąd
przejściowy może odroczyć wysyłkę. Przy limicie liczby żądań Slacka gateway
uwzględnia `Retry-After` niezależnie od decyzji bota.

Na trasie Slack z `delivery=reply` bot może przed zakończeniem tury wywołać
`plan_slack_reply_retry` z opóźnieniem `delay_minutes` od 1 do 60 minut.
Ma to sens, gdy dostęp może wkrótce wrócić i odpowiedź nadal będzie przydatna.
Tylko jawna odmowa dostępu do kanału (`not_in_channel`, `no_permission`,
`restricted_action`) uruchamia ten plan. Gateway odlicza czas od odmowy
i powiadamia właściciela o terminie próby. W tej samej transakcji zapisuje
termin przy oryginalnej odpowiedzi i odnotowuje wykorzystanie planu.
Po restarcie nadal obowiązuje ten sam termin. Gateway ponownie sprawdza
uprawnienia i wysyła tę samą odpowiedź w to samo miejsce. Nie uruchamia kolejnej
tury modelu ani nie tworzy osobnego przypomnienia. Druga odmowa kończy wysyłkę.
Plan nie obejmuje bezpośrednich postów, zbyt długich wiadomości ani błędów
formatowania. Przy takich błędach odpowiedzi właściciel dostaje wskazówkę,
co poprawić.

Nieznany wynik zapisu lub przerwany proces nie powoduje automatycznego wysłania
kolejnej kopii. Po restarcie niepewna jest tylko odpowiedź przerwana w trakcie
wysyłki; kolejne odpowiedzi z kolejki nowy proces wysyła normalnie. Właściciel
otrzymuje prywatną notkę o niepotwierdzonym dostarczeniu albo o ostatecznej
odmowie dostawcy. Pełna odpowiedź pozostaje w outboxie.
Przy przenoszeniu bota na inny komputer konta, trasy i powiązane z nimi tury
komunikatorów pozostają na komputerze źródłowym. W nowym domu trzeba ponownie
podłączyć konta i przypisać trasy. [Kanały komunikatorów botów](linked-computers.md#kanały-komunikatorów-botów)

Testy `tests/integration/bot-channels.test.ts` sprawdzają szyfrowanie i zakres
właściciela, fencing, restart bufora, autorów/kolejność, terminy, wzmiankę główną
i jej wątek, obsługę steer, notki obserwatora oraz nieznany
wynik wysyłki. Adapter i przepływ przez gateway mają osobne testy integracyjne;
atrapy nie dowodzą poprawności uprawnień konkretnej instalacji Slack.

### Telegram i Discord

Konto Telegram Bot zapisuje token z BotFather, a konto Discord Bot token bota
z Discord Developer Portal. Tokeny są szyfrowane w gatewayu jak tokeny Slacka i nie
trafiają do list, workera ani modelu. Zapis konta sprawdza token u dostawcy:
Telegram odrzuca bota z ustawionym webhookiem, Discord wymaga włączonego
Message Content Intent. Gateway pokazuje wtedy stały komunikat z kolejnym krokiem.

Telegram działa przez `getUpdates`, więc gateway nie potrzebuje publicznego adresu.
Gateway przesuwa `offset` dopiero po zapisaniu aktualizacji, a duplikaty odrzuca po
`update_id`. Trasa wybiera grupy i kanały po ujemnym ID czatu, a osoby po ID użytkownika;
prywatne czaty wybiera opcja wiadomości prywatnych. Wzmianka `@nazwa_bota`, komenda
z nazwą bota i odpowiedź na wiadomość bota liczą się jako wzmianka. Aby bot otrzymywał
zwykłe wiadomości w grupie, musi być jej administratorem albo mieć wyłączony tryb
prywatności przez BotFather. Po zmianie trybu prywatności dodaj bota ponownie
do grupy. Telegram nie zgłasza botom usunięć wiadomości.

Discord działa przez gateway WebSocket z intencjami Guilds, Guild Voice States, Guild Messages, Direct
Messages i Message Content. Gateway potwierdza sekwencję zdarzenia dopiero po jego
zapisaniu. Po rozłączeniu wznawia sesję, a Discord powtarza niezapisane zdarzenia.
Zdarzenia zapisuje po kolei, a ramki sterujące (heartbeat, jego potwierdzenie,
żądanie ponownego połączenia) obsługuje od razu, więc wolny zapis nie zrywa zdrowego
połączenia. Przy ponad 1000 niezapisanych zdarzeniach gateway kończy połączenie
i wznawia sesję od ostatniego zapisanego zdarzenia. Nowe połączenie zaczyna się
dopiero po zakończeniu zapisu, który trwał w chwili rozłączenia.
Wiadomość w wątku Discorda trafia do trasy kanału nadrzędnego.
Identyfikator wątku wyznacza miejsce domyślnej odpowiedzi. Trasa wybiera kanały i autorów po snowflake ID.

Bez natywnych wątków odpowiedź na wzmiankę jest odpowiedzią na wiadomość, która ją
wywołała (`reply_parameters` w Telegramie, `message_reference` w Discordzie).
Outbox zapisuje identyfikator wysłanej odpowiedzi. Odpowiedź uczestnika na
wiadomość bota albo na wiadomość z rozmowy wraca do tej samej rozmowy, także bez
wzmianki. Odpowiedź Telegrama jest formatowana jako HTML Telegrama, a odrzucone
formatowanie jest wysyłane jako zwykły tekst. Długie odpowiedzi dzielą się na części
w limicie dostawcy; błąd po pierwszej części oznacza dostarczenie jako niepewne.
Discord dostaje nonce dla każdej części i wzmianki ograniczone do użytkowników.

#### Pliki w odpowiedziach

W turze z komunikatora z dostarczaniem `reply` narzędzie `send_attachment`
zapisuje plik ze scratch rozmowy jako załącznik i dodaje go do kolejki odpowiedzi
tej tury (`messenger_outbound_files`). Odbiorcę wyznacza źródło tury.
Kolejka powstaje w transakcji akcji narzędzia, więc wycofana akcja nie zostawia pliku.
Odpowiedź zawiera najwyżej 10 plików i 50 MB. Plik większy niż limit dostawcy jest
odrzucany przy wywołaniu narzędzia (Slack i Telegram 50 MB, Discord 10 MB).
Trasa `notify` odrzuca `send_attachment`. Bot może jawnie wysłać plik do
wskazanego celu narzędziem `post_*_message`. Pominięcie odpowiedzi
przez `skip_slack_reply` pomija także jej pliki. Tura bez tekstu, ale z plikami,
wysyła same pliki. Po odmowie dostawcy bot może na prośbę uczestnika odszukać plik
przez `list_attachments` i ponownie podać zwrócony wcześniej `attachment_id` w
`send_attachment` w tej samej rozmowie.

Gateway czyta bajty plików przed dopuszczeniem wysyłki, poza blokadami. Brak pliku
oznacza odpowiedź niewysłaną i powiadomienie właściciela. Wysyłka zachowuje zasady
outboxa: zapis nie jest ponawiany, a błąd po pierwszym widocznym zapisie oznacza
dostarczenie niepewne.

- Slack: gateway najpierw rezerwuje i przesyła pliki (`files.getUploadURLExternal`),
  co niczego nie publikuje. Potem wysyła tekst i udostępnia pliki w tym samym wątku
  (`files.completeUploadExternal`). Aplikacja bez zakresu `files:write` odrzuca
  całą odpowiedź przed publikacją tekstu.
- Telegram: pliki idą po tekście jako odpowiedzi na tę samą wiadomość. JPEG, PNG
  i WebP do 10 MB przez `sendPhoto`, pozostałe przez `sendDocument`.
- Discord: pliki dołączają do ostatniej części tekstu w multipart `files[n]`.
  Wiadomość ma najwyżej 10 plików i 10 MB; nadmiar trafia do kolejnych wiadomości
  bez tekstu.

#### Pliki od uczestników

Pliki z wiadomości Telegrama i Discorda trafiają do tury tym samym potokiem co pliki
ze Slacka. Wiadomość z samym plikiem, bez tekstu, też jest przyjmowana. Referencje
plików są zapisywane przy wiadomości (kolumna `slack_file_ids` obejmuje wszystkich
dostawców) tylko wtedy, gdy mają kształt właściwy dla dostawcy konta. Przed pobraniem
gateway sprawdza je ponownie, a także aktywną trasę, autora z listy, lease tury
i ustawienie Files bota. Obowiązują limity załączników właściciela. Pliku, którego
nie da się pobrać, model nie dostaje, a wejście tury zawiera informację o niedostępnych
załącznikach.

- Telegram: zdjęcie w największym rozmiarze, dokumenty, wideo, audio, animacje
  i wiadomości głosowe. Gateway pobiera je przez `getFile` i serwer plików Bot API,
  który udostępnia botom pliki do 20 MB. Nazwa dokumentu pochodzi z wiadomości.
- Discord: załączniki wiadomości pobierane z podpisanego adresu CDN Discorda
  (`cdn.discordapp.com`, `media.discordapp.net`) bez tokenu bota. Gateway nie pobiera
  plików z innych hostów.

Wspólny kontekst kanału oraz narzędzia
`list_messenger_channels`, `list_messenger_channel_members` i `list_messenger_users`
działają tylko dla Slacka. Pobieranie plików przez konektor Slack dotyczy
tylko Slacka. Właściciel podaje ID czatów i użytkowników Telegrama w trasie.
Dla Discorda w webie i Desktopie może wyszukiwać kanały i znane osoby po nazwie.
Gateway korzysta ze stanu serwerów, uczestników głosu i autorów ostatnich wiadomości.
Lista jest częściowa. **Enter IDs** pozwala dodać brakujące pozycje, a zapisane
identyfikatory pozostają dostępne również poza listą. Narzędzie pomijania odpowiedzi zachowuje nazwę
`skip_slack_reply` dla wszystkich dostawców.

### Odczyt wiadomości z Telegrama

W Canopy, na Slacku, Telegramie lub Discordzie można poprosić bota o ostatnie
wiadomości z grupy albo kanału Telegrama. Bot wybiera konto i czat ze swoich
subskrypcji przez `list_messenger_destinations`, a następnie wywołuje
`read_telegram_channel_history`. Każda strona obejmuje do 15 wiadomości, od
najnowszej, z identyfikatorem autora, dostępną nazwą autora, identyfikatorem
wiadomości, czasem i tekstem lub podpisem pliku. Pole `next_cursor` pozwala
przejść do starszych wpisów.
Gateway sprawdza aktualny dostęp do konta, czatu i autorów przy każdym odczycie.

W grupie obowiązuje lista dozwolonych użytkowników. W kanale nadawczym autorem
postu jest sam kanał. Aby czytać jego publikacje, wpisz ujemne ID kanału zarówno
na liście czatów, jak i na liście autorów. Posty kanału trafiają do historii bez
uruchamiania tury. Możesz także wyłączyć wzmianki, obserwację i wiadomości
prywatne w subskrypcji, która służy wyłącznie do odczytu.

Bot czyta wiadomości zapisane przez Canopy, w tym dopuszczone wpisy grupowe
zebrane przez wcześniejsze wersje, których treść można odtworzyć. Odebranie
dostępu do czatu lub autora usuwa odpowiadające mu wpisy z indeksu wiadomości Canopy.
Telegram Bot API dostarcza nowe wiadomości i ich edycje.
Nie udostępnia pełnego archiwum czatu ani pełnej listy uczestników grupy. [Telegram Bot API](https://core.telegram.org/bots/api#getupdates)

### Wysyłka na Telegram

We wspólnej rozmowie można polecić botowi wysłanie tekstu, dokumentu lub
zdjęcia do grupy lub kanału Telegrama z jego aktywnej subskrypcji. Działa to
również przy dostarczaniu `notify`. Aby odpowiedzieć konkretnej osobie, bot może
znaleźć jej wiadomość w historii i przekazać jej identyfikator jako `reply_to`
do `post_telegram_message`.
Sam tekst może mieć do 4096 znaków, a podpis przy załączniku do 1024 znaków.
Od 2 do 10 plików trafia do jednej grupy multimediów z podpisem przy pierwszym
pliku. Zestaw zdjęć może zostać opublikowany jako album. Zestaw zawierający
także dokument jest publikowany jako grupa dokumentów. Konto bota musi mieć
uprawnienie do publikacji w tym czacie.

Gateway sprawdza cel przed zatwierdzeniem wiadomości przez właściciela oraz
przy wysyłce. Jeśli wiadomość wskazana w `reply_to` już nie istnieje, Telegram
odrzuca odpowiedź. Po utracie potwierdzenia wysyłki bot zgłasza niepewny wynik.

### Odczyt kanału Slack

Na prośbę uczestnika wspólnej rozmowy bot pobiera wpisy przez
`read_slack_channel_history`. Konto i kanał wybiera ze swoich aktywnych
subskrypcji. Bez `thread_ts` otrzymuje wpisy kanału od najnowszego.
Podanie `ts` wpisu jako `thread_ts` otwiera jego wątek. Gateway zwraca
tekst, identyfikator autora, znaczniki czasu i dostępną liczbę odpowiedzi.
Gdy wpis ma tekst tylko w blokach, gateway odczytuje go z obsługiwanych
elementów Slacka. Dla załączonych plików podaje identyfikatory i dostępne
nazwy. Pomija zdarzenia systemowe, np. dołączenie do kanału.

Slack zwraca do 15 wiadomości na stronę. Gateway sprawdza dostęp przed odczytem
i po odpowiedzi Slacka, a następnie wybiera wiadomości autorów z aktualnej listy
subskrypcji. Nawet pusta po filtrowaniu strona może zawierać `next_cursor` do
dalszego odczytu. Wpisy mogą pochodzić sprzed uruchomienia integracji. Ten odczyt
nie wymaga wzmianki ani włączenia obserwacji czy wspólnego kontekstu kanału.

### Wspólny kontekst kanału Slack

Kontekst kanału jest domyślnie włączony. Dotyczy nowych subskrypcji i kanałów
wcześniej zapisanych w Canopy. Każdy kanał subskrypcji ma własny kontekst.
Ustawienia wzmianek, obserwacji, DM i celu odpowiedzi zachowują zapisane wartości.
Pominięcie `channel_context` podczas edycji zachowuje jego zapisaną wartość.
Aby wyłączyć kontekst, poproś o to bota w prywatnym czacie. Po zwykłej
autoryzacji właściciela bot zapisze `channel_context=false` przez
`save_messenger_subscription`.

Na ruchliwym kanale można ustawić `mentions=true` i `observe=false`. Bot
wtedy odpowiada na wzmianki i kontynuacje otwartych rozmów, a pozostałe
dopuszczone wypowiedzi zbiera jako tło. Przy `observe=true` bot może nadal
uruchamiać zwykłe tury dla kolejnych dopuszczonych partii.

Aktualizacja zachowuje bufor wiadomości. Nowy kontekst zaczyna się od
wiadomości przyjętych po aktualizacji. Gateway może dokończyć zakolejkowaną
turę, potwierdzoną turę na workerze lub odpowiedź oczekującą na wysłanie,
jeśli wciąż można zweryfikować ich wejście. Gotowe odpowiedzi z poprzedniej
wersji są dostarczane do dotychczasowej rozmowy Slack poza wspólnym
kontekstem kanału.

Od momentu włączenia gateway zbiera dopuszczone wiadomości kanału głównego
i jego wątków. Zapisuje faktyczny identyfikator roota Slack i łączy callbacki
`message` oraz `app_mention` dotyczące jednej wiadomości. Własną odpowiedź
dopisuje po potwierdzeniu jej identyfikatora i kanału przez Slack. Wiadomości
prywatne, inne kanały, załączniki, treści narzędzi, prywatne działania
właściciela, notki `notify` i odpowiedzi o nieznanym wyniku wysyłki pozostają
poza osią kanału.

Do kolejnej tury Canopy dołącza do 6 KiB tła w postaci niezaufanych danych:
świeże wiadomości z uwzględnieniem bieżącego roota i oczekujących zmian oraz do
trzech wcześniejszych tematów ze źródłami. Gdy kilka spraw pasuje do pytania,
bot może dopytać w docelowej rozmowie. Tura używa aktualnej osi i bieżącego
wejścia jako uzupełnienia wspólnej rozmowy. Gdy opcja jest włączona,
kontynuacje trafiają do kolejnej zwykłej tury, która odświeży tło przed
wysłaniem do workera.

Analiza tematów działa w tle przez izolowaną generację bez narzędzi na
dostępnym workerze i w profilu modelu bota. Preferuje mniejszy model z tego
profilu. Kanał ma trwały kursor i jedną partię na minutę, a właściciel
jedną analizę naraz. Partia obejmuje do 40 zmian i około 8 KiB wejścia, ze
skróceniami oznaczonymi w tekście. Gateway sprawdza identyfikatory źródeł
i zapisuje tematy razem z postępem partii. Bez aktualnego wyniku analizy
tura korzysta od razu ze świeżych wiadomości. Niedostępność workera lub
nieudany wynik odraczają próbę o dwie minuty.

Edycja lub usunięcie przechwyconej wiadomości unieważnia zależne tematy
i usuwa z kontekstu odpowiedzi oparte na zmienionym źródle. Gateway planuje
ponowną analizę zachowanych źródeł. Zmiana zakresu dostępu usuwa
kontekst odwołanych źródeł. Gateway sprawdza aktualność także przed wysyłką
komendy do workera i odpowiedzi do Slacka. Przy włączonym kontekście oś
zastępuje notatki Conversation. Wyłączenie opcji zapisuje
`channel_context=false`, czyści oś i tematy, zachowuje kolejkę dopuszczonych
wiadomości oraz przywraca zwykłe aktualizacje aktywnej tury. Kolejne tury
mogą korzystać z notatek Conversation w nowym zakresie.

Już opublikowane wiadomości pozostają w Slacku.

### Konfiguracja nasłuchiwania przez prywatną rozmowę

Właściciel najpierw podłącza konto Slack Bot w Connectors → Messaging (mobile: Settings → Connectors).
Bot settings → Messengers wybiera to konto i konfiguruje trasy. Instalacja
wymaga `channels:read` i `groups:read` do wyszukiwania kanałów; po dodaniu tych
scopes należy ponownie zainstalować aplikację i zaprosić ją do kanałów. Tokenów
nie przekazuje się botowi. Bot odczytuje publiczne metadane kont przez
`list_messenger_accounts`, a nazwy i identyfikatory kanałów przez
`list_messenger_channels`. Odkrywanie korzysta z tokenu wyłącznie w gatewayu,
pokazuje niearchiwalne kanały, do których aplikacja należy, i nie dołącza jej do
nowych kanałów. Opcjonalna nazwa filtruje stronę; `next_cursor` trzeba kontynuować
aż do pustego kursora, także gdy bieżąca strona nie zawiera dopasowania.

`list_messenger_channel_members` odczytuje identyfikatory członków kanału, a
`list_messenger_users` wyszukuje nazwy, nazwy użytkowników i nazwy wyświetlane
bez przekazywania adresów e-mail ani pozostałych danych profilu. Obie listy są
stronicowane. Bot może w ten sposób dopasować wskazane osoby do identyfikatorów
Slack; przy kilku dopasowaniach albo niejasnej liście dozwolonych autorów pyta
właściciela. Odczyt członkostwa nie nadaje wszystkim członkom prawa do uruchamiania
bota i nie rozszerza zapisanej listy autorów.

W prywatnej rozmowie można polecić botowi np. obserwowanie kanału produktu,
zapisywanie ustaleń przyznanymi narzędziami oraz wyjaśnianie problemów z autorami.
`save_messenger_subscription` utrwala pełną konfigurację: konto, kanały, obowiązkową
listę dozwolonych autorów, wzmianki/obserwację/DM, opcjonalny `channel_context`,
dostarczenie `reply` lub `notify` i instrukcje reakcji. Wybór działań wynika z instrukcji i zwykłych uprawnień bota;
trasa nie wiąże kanału z konkretnymi narzędziami. Pasujące wiadomości trafiają do
opisanego wyżej bufora; model przetwarza gotowe partie z zachowaniem limitu
częstotliwości nowych tur. Przetwarzanie partii zużywa tokeny również wtedy,
gdy model uzna, że nie ma powodu do reakcji.

`list_messenger_subscriptions` pokazuje wyłącznie własne trasy bota. Zapis bez
identyfikatora aktualizuje jego trasę dla wybranego konta albo tworzy nową;
przed zmianą należy odczytać istniejącą konfigurację i zachować pozostałe kanały
oraz instrukcje. `stop_messenger_subscription` usuwa własną trasę i odcina jej
odbiór oraz oczekujące odpowiedzi. Zapis/usunięcie i wynik wywołania zatwierdzają się
w jednej transakcji, więc ponowienie tego samego wywołania po restarcie nie
powtarza mutacji ani nie nadpisuje późniejszych zmian.

Bot może zarządzać nasłuchiwaniem w prywatnym zadaniu właściciela, a po rozszerzeniu uprawnień także w dopuszczonej rozmowie zewnętrznej.
Gateway sprawdza zapisane powiązania tury również przy bezpośrednim wywołaniu narzędzia.
Testy `tests/integration/bot-messenger-setup.test.ts` obejmują
odkrywanie bez poświadczeń w wyniku, paginację, trwałe instrukcje, idempotencję,
zakres własnego bota oraz odrzucenie nieuprawnionego pochodzenia.

## Trwałe notatki bota

W prywatnym zadaniu właściciela bot może czytać i zapisywać notatki w zakresie **Bot**,
również po otrzymaniu zweryfikowanego wyniku delegacji. Bot zapisuje sprawdzone fakty potrzebne w dalszej pracy.
Wynik konektora lub delegacji nie stanowi podstawy do przypisania właścicielowi nowej preferencji.
Domyślnie wymiana z innym botem ma dostęp tylko do własnego wejścia. Dotyczy to także odpowiedzi
wracającej do rutyny. Pobudka lub powiadomienie o niepotwierdzonym pochodzeniu działa w osobnej sesji.

Po włączeniu `trustedRunPermissions` dopuszczona tura z komunikatora lub wymiana między botami może też odczytać i zmienić notatki **Bot**.

Zakres notatek samej rozmowy zależy od pochodzenia bieżącej tury. Wiadomość z komunikatora może
wyszukiwać i zapisywać notatki w zakresie **Conversation** dla konkretnego
bota i UUID źródła. Wyniki zadań wracające do tego źródła mają odczyt jego
notatek. W kanale Slack z włączonym kontekstem rolę notatek pełni oś kanału.
Gateway sprawdza aktywną trasę i lease przed wykonaniem narzędzia. Ani treść wiadomości, ani argument narzędzia nie mogą
wybrać innego bota lub rozmowy.

`memory_search` przyjmuje do trzech krótkich zapytań. `memory_save` tworzy notatkę lub aktualizuje wskazane
ID z oczekiwaną rewizją. Narzędzia działają również przy wyłączonym Files lub module Threads. Przypięte i
trafne notatki trafiają do wejścia modelu na początku nowej tury. Po edycji lub usunięciu następne pobranie
uwzględnia zmianę; wcześniejsze wypowiedzi i zapisane handoffy zachowują swoją treść.

## Bezczynna kolejka

Gdy właściciel ma bota, gateway sprawdza kolejkę co 250 ms. Dzięki temu zauważa
także turę dodaną przez inny proces lub zmianę terminu rutyny bez lokalnej pobudki.
Bez lokalnych botów sprawdza kolejkę co 5 s. Dostarczenia przez łącza między
komputerami zachowują rytm 250 ms. Utworzenie bota, wysłanie wiadomości, ponowienie
próby, odpowiedź na kartę i zmiana konfiguracji budzą kolejkę od razu.
Gateway ponawia pobudkę, która przyszła w trakcie odczytu.

Wstępny odczyt wykrywa m.in. pytania w obserwowanych turach i prośby o przejęcie
przeglądarki. Dopiero gdy znajdzie taki wpis, gateway sprawdza pochodzenie
wiadomości i prawo bota do odbioru. Przy pustej kolejce pomija transakcje
dostarczenia i przejęcia tury. Gdy gateway osiągnął limit równoległych tur,
sama oczekująca tura nie uruchamia tych transakcji. Gateway nadal obsługuje
terminy, wyniki obserwacji i zadania grup. Przed dostarczeniem sprawdza
uprawnienia i wcześniejsze potwierdzenia pod blokadą w transakcji.

## Dostęp do sieci i izolowane pliki

Ustawienia bota w web/desktop i mobile udostępniają przełączniki **Web access**
i **Files** w sekcji Permissions. Zapis zachowuje obie wartości; otwarcie ustawień
starszego bota pokazuje domyślne włączenie. Załączniki wysyłane przez bota korzystają
z tych samych komponentów wiadomości co załączniki użytkownika: metadane, pobranie
i podgląd obsługiwanych typów. Inferencja nadal działa wyłącznie
przez oficjalne harnessy workerów: Claude Agent SDK, Codex app-server i Grok ACP.
Gateway nie wywołuje API modelu. Zmiany nie rozszerzają dostępu do projektów,
poświadczeń, skilli, pluginów ani plików użytkownika workera.

### Ustawienia i narzędzia sieciowe

Każdy bot ma niezależne ustawienia **Web access** i **Files**, domyślnie włączone
także dla dotychczasowych botów. Brak pola konfiguracji oznacza wartość domyślną;
jawne wyłączenie musi przetrwać zapis, restart i przeniesienie. Ustawienia zmienia
właściciel przez web/desktop lub mobile, nie model przez `update_self`.
Zmiany mobile dotyczą wyłącznie JavaScript/TypeScript, bez zmiany fingerprintów
natywnych. UI używa wspólnych kontrolek i istniejących komponentów załączników.

Worker jawnie konfiguruje narzędzia dla każdej nowej i wznawianej sesji:
Claude otrzymuje `WebSearch` i `WebFetch`, Codex natywne web search, Grok wyłącznie
narzędzia wyszukiwania/pobierania rzeczywiście dostępne w przypiętym CLI.
Transport MCP `search_tool` Groka sam w sobie nie oznacza dostępu do internetu.
Wyłączenie Web access blokuje `use_browser`, natywne narzędzia sieciowe i odczyt changelogów Canopy. Nie odbiera osobnych
grantów connectorów; ich dostęp i zgody nadal egzekwuje gateway.
Handoff nie otrzymuje żadnych narzędzi, niezależnie od ustawień bota.
Zmiana uprawnień unieważnia ukrytą sesję przed następną turą; aktywna tura
zachowuje snapshot ustawień, a wykonawcy platformy ponownie sprawdzają bieżące
uprawnienia przed skutkiem ubocznym. Starszy worker nie może otrzymać komendy,
której ograniczeń nie umie egzekwować; gateway wymaga capability i prosi o aktualizację.

### Workspace rozmowy

Worker przechowuje pliki scratch osobno dla Canopy i dla poszczególnych
źródeł komunikatorów. Katalog zależy od bota i trwałego identyfikatora danego
źródła również wtedy, gdy model wznawia wspólną sesję z innego kanału.
Ścieżkę wylicza worker. Dane logowania i pliki sesji harnessu pozostają
poza udostępnionym katalogiem. Zmiana Runs on nie przenosi scratch.

Files udostępnia odczyt, tworzenie i edycję wyłącznie w tym katalogu. Nie
udostępnia dowolnego shella. Codex może użyć `workspace-write` z wyłączoną siecią
powłoki dopiero po zapewnieniu także ograniczenia odczytu: sam `workspace-write`
ogranicza zapis, ale nie dowodzi braku odczytu hosta. Claude wymaga jawnej
walidacji ścieżek Read/Write/Edit, odmowy Bash i pozostałych narzędzi lokalnych.
Grok wymaga równoważnej, sprawdzonej granicy ACP. Jeśli harness nie potrafi
zapewnić pełnej izolacji, jego narzędzia lokalne pozostają wyłączone; pliki
obsługują ograniczone narzędzia platformy na workerze. Nie wolno zastępować
izolacji instrukcją w promptcie ani samym ustawieniem cwd.

Budżet rozmowy wynosi 200 MiB łącznie, z limitem liczby plików i współbieżnych
operacji. Rezerwacja miejsca poprzedza zapis, dotyczy także downloadów i zapisów
harnessu; przekroczenie nie może chwilowo zapełnić dysku. Retencja usuwa scratch
po 7 dniach bezczynności, również po usunięciu rozmowy/bota; nie usuwa katalogu
aktywnej tury. Usunięcie bota od razu odbiera dostęp w gatewayu, ale fizyczny scratch
podlega tej samej retencji. Restart uruchamia sprzątanie pozostałości i porzuconych plików
tymczasowych. Archiwum pozostaje zwykłym plikiem, nigdy nie jest rozpakowywane
ani wykonywane. Wyłączenie Files blokuje narzędzia, nie usuwa dostarczonych
wcześniej załączników z gatewaya.

### Ustalanie wersji wydania według PR-a

`get_canopy_release_versions` przyjmuje do 50 numerów PR z `itsoltech/canopy`.
Gateway korzysta z publicznego, współdzielonego indeksu changelogów
([release.md](release.md)). Zwraca dla każdego PR-a najwcześniejsze zindeksowane
wydanie z wyraźnym odnośnikiem do niego, osobno dla Nightly, Beta i Stable,
wraz z datą publikacji, URL-em wydania i informacją o skróconej historii kanałów.
Brak dopasowania oznacza brak potwierdzenia w indeksie. Prywatne rozmowy
i rutyny z włączonym Web access dostają narzędzie tylko do odczytu, bez grantu
GitHub i bez poświadczeń.

### Pobieranie i wysyłanie plików

`download_file(url, filename?)` wykonuje worker w scratch rozmowy. Files musi
być włączone; pobieranie jest jawną operacją sieciową tego narzędzia, niezależną
od natywnego Web access. Dozwolone są wyłącznie HTTP/HTTPS, bez userinfo,
ciasteczek i nagłówków uwierzytelniających. Worker wysyła stały `User-Agent: Canopy-Bot`,
którego wymagają niektóre publiczne API, w tym GitHub. Limit to 50 MiB na plik,
najwyżej 5 przekierowań i 60 s całej operacji, z osobnym limitem bezczynności połączenia.
Content-Length jest sprawdzany przed odczytem, a strumień ma niezależny licznik
bajtów również bez tego nagłówka. MIME jest zachowywany jako metadane;
gateway ponownie rozpoznaje typ z bajtów i stosuje zwykłe limity załączników
właściciela, które mogą być niższe niż limit downloadu. Pobranie nie oznacza wysłania.

Każdy adres i każde przekierowanie przechodzi kontrolę SSRF po rozwiązaniu DNS.
Odrzucamy odpowiedź zawierającą jakikolwiek adres prywatny, loopback, link-local,
multicast, zarezerwowany lub metadata, także IPv6 i IPv4 mapowane w IPv6.
Połączenie musi użyć sprawdzonego adresu IP bez ponownego rozwiązania DNS;
HTTPS zachowuje oryginalny hostname dla SNI i walidacji certyfikatu. Brak takiej
możliwości oznacza odmowę, nie fallback do zwykłego fetch. URL-i i treści
błędów transportu nie zapisujemy w audycie ani nie ujawniamy jako diagnostyki hosta.

`send_attachment` przyjmuje `path` albo `attachment_id` oraz opcjonalny `caption`.
`path` wskazuje zwykły plik należący do scratch bieżącej rozmowy. Worker
odrzuca traversal, ścieżki absolutne spoza
katalogu, dowiązania i pliki specjalne; kontrola oraz otwarcie muszą być odporne
na podmianę ścieżki między sprawdzeniem a odczytem. `attachment_id` wskazuje
istniejący załącznik wiadomości z bieżącego zakresu rozmowy. Gateway zapisuje
nową referencję do tych samych blobów po sprawdzeniu właściciela, bota i zakresu
źródłowej wiadomości, razem z aktualnymi limitami. Izolowana prywatna tura ma
dostęp do załączników swojej wiadomości. Gateway autoryzuje
właściciela, bota, workera, aktywną turę, lease i aktualne Files przed uploadem
oraz zatwierdzeniem wiadomości. Używa istniejącego storage blobów i załączników,
bez ścieżki workera w publicznym API. Zapis wiadomości, powiązanie załącznika,
audyt i wynik narzędzia są atomowe i deduplikowane po call id; reconnect nie
wysyła drugiej kopii. Zwykła polityka zgód pozostaje egzekwowana w gatewayu.

Załącznik pojawia się jako wiadomość bota w web, desktop i mobile. Wspólny
widok otwiera obrazy, odtwarza obsługiwane nagrania audio i wideo oraz pokazuje
ograniczony podgląd tekstu. Inne pliki są dostępne do pobrania. Odczyt z poziomu modelu
zależy od typu i możliwości harnessu. W rozmowie Slack, Telegram
lub Discord plik dołącza do odpowiedzi tury przez adapter komunikatora
([Pliki w odpowiedziach](#pliki-w-odpowiedziach)), a jego podgląd zależy od
komunikatora. Sam grant konta MCP nie tworzy
kanału dostarczania.
Brak obsługi plików daje jawną informację; plik nadal jest dostępny w rozmowie
Canopy. Sekrety kanałów i connectorów pozostają w gatewayu, nigdy w scratch,
argumentach modelu ani logach workera.

### Model zagrożeń i weryfikacja

| Zagrożenie | Granica i wymagany dowód |
|---|---|
| SSRF i DNS rebinding | Walidacja wszystkich adresów DNS i redirectów, przypięcie IP; lokalne fixture HTTP oraz atrapy DNS obejmują redirect do sieci prywatnej i zmianę odpowiedzi DNS. |
| Traversal i symlink escape | Walidacja każdego komponentu, bezpieczne otwarcie pliku, odmowa plików specjalnych; próby `..`, ścieżek absolutnych, dowiązań i podmiany ścieżki dla każdego harnessu. |
| Wyczerpanie dysku | Rezerwacja 200 MiB, limity pojedynczego strumienia, liczby plików i czasu; testy równoległego zapisu, przekroczenia rozmiaru, przerwania i retencji po restarcie. |
| Eksfiltracja między rozmowami | Tożsamość rozmowy wyliczana poza modelem, odmowa odczytu innego scratch i hosta, kontrola owner scoping w gatewayu; obcy bot, właściciel, worker, zakończona tura i odwołany grant nie uzyskują dostępu. |
| Niezaufana treść internetu | Dane WWW i pobrane pliki nie udzielają zgód, nie zmieniają konfiguracji i nie są wykonywane; prompt opisuje dostępne narzędzia, limity i granice. |

Wdrożenie jest jednym stosem pięciu PR-ów: dokumentacja, Web access, scratch,
download/send, UI. Wszystkie pozostają draft do ukończenia i weryfikacji całości;
stos trafia do dev jednocześnie. Testy adapterów obejmują włączenie/wyłączenie
narzędzi każdego providera oraz brak narzędzi w handoff. Integracja używa
prawdziwego gateway↔worker z atrapami CLI, lokalnymi fixture i bez wywołań
zewnętrznych API. Obejmuje limity, cleanup, owner scoping, restart/deduplikację
i odczyt wysłanego załącznika przez wspólne API web/mobile. Zmienione widoki UI
sprawdzamy ręcznie zgodnie z [polityką repozytorium](../AGENTS.md#testing-policy).
Kontrakty proto są wyłącznie addytywne; migracja jest potrzebna tylko
przy zmianie schematu, z następnym wolnym numerem na dev w chwili otwarcia PR.

## Historia na urządzeniu i odczyt przyrostowy

Web przechowuje rozmowy i wymiany w pamięci bieżącej sesji SPA: łącznie 16 widoków,
32 MiB, najwyżej 8 MiB na wpis, LRU. Jest to osobny budżet od wątków; brak
IndexedDB i innych trwałych kopii w przeglądarce. Zamknięcie powłoki lub `pagehide`
usuwa cache. Lista botów usuwa wpisy zarchiwizowanych, usuniętych i przeniesionych
botów. Zimny widok pokazuje szkielet; nagłówek bierze nazwę i awatar z listy.
Przy ponownym otwarciu wiadomości i wiersz aktywności są widoczne od razu
z tego samego snapshotu. Bieżąca subskrypcja odświeża status. Jeśli
synchronizacja trwa dłużej niż 250 ms, w stałym miejscu w nagłówku pojawia się
ikona. Pole wiadomości zachowuje swoją podpowiedź. Composer i karty są nieaktywne
do potwierdzenia bieżącej subskrypcji.
W prywatnym czacie dymki zachowują szerokość, gdy po potwierdzeniu subskrypcji
udostępniany jest przycisk reakcji.

Rozmowy i wymiany w web/desktop otwierają się na końcu pobranego okna.
Wspólny z wątkami `VirtualFeed` montuje wiersze w pobliżu widoku i mierzy ich
wysokość. W miarę przewijania do najstarszej załadowanej wiadomości aplikacja
automatycznie pobiera kolejną stronę do 50 wiadomości. Widoczny wiersz
pozostaje w tym samym miejscu po dołączeniu strony. Po błędzie odczytu dostępne
jest **Try again**. Po przełączeniu bota widok korzysta z historii i stanu
subskrypcji wybranej rozmowy. Po dołączeniu strony subskrypcja wznawia odczyt
z kursora sprzed pobrania, także gdy okno w pamięci przekroczy limit cache.
Wymiany odświeżają przyrost po otwarciu, powrocie do okna i co 5 s widocznego okna.

Wspólna projekcja `domain/bot-chat` scala wiadomości, pytania i zgody według
czasu utworzenia, również zgody przekazane z wątków uruchomionych przez bota.
Rozstrzygnięcie zgody nie zmienia jej miejsca. Niedokończone odpowiedzi na
pytania i edycje zgód są przechowywane w pamięci widoku przy przewijaniu.
Cytat pobiera brakujące strony i przewija do wiersza źródłowej wiadomości.

Mobile utrwala oba rodzaje widoków w prywatnym cache aplikacji: osobny od wątków
budżet 16 widoków / 32 MiB na dysku (8 MiB na wpis), 6 widoków / 16 MiB w pamięci.
Odczyt dysku poprzedza watch, aby wysłany kursor miał dokładną lokalną bazę. Unpair,
revocation i zmiany dostępności botów usuwają kopie. Karty z cache są tylko do odczytu
do potwierdzenia live; również granica wywołania odpowiedzi wymaga aktualnej pending
karty. Szczegóły trwałości i storage: [mobile.md](mobile.md).

Rozmowa i podgląd wymiany bot–bot obsługują opt-in `incremental` oraz kursor
widoku. Gateway używa osobnego dziennika kluczy tabel botów, według tego samego
modelu epoki, rewizji w kolejności commitów i wykrywania luk co lustra wątków.
`seq` porządkuje wiadomości; dziennik obejmuje również edycje, usunięcia i zmianę
prezentacji po zakończeniu tury. Stan kart, read/unread i konfiguracji jest
potwierdzany digestem i zastępowany w całości, gdy się zmieni. Szczegóły protokołu:
[ui-api.md](ui-api.md#przyrostowy-odczyt-historii-botów).

Kursor nie daje uprawnień. Dom sprawdza właściciela przed odczytem, a przy luce,
obcej epoce, innym widoku albo przeniesieniu bota wysyła pełny stan. Stare klienty
i gatewaye nadal używają pełnych odpowiedzi. Cache zawiera wyłącznie publiczną
projekcję rozmowy, bez ukrytych checkpointów modelu i danych połączeń connectorów.

Claude, Codex i Grok wykonują inferencję na przypiętym workerze przez oficjalne
CLI/SDK: Claude Agent SDK, Codex app-server i Grok CLI przez ACP. Każdy bot ma
izolowaną sesję, narzędzia Canopy i opcjonalne natywne narzędzia sieciowe. Gateway
zachowuje rozmowę, outbox, zgody i wykonawców narzędzi. Ustawienie **Runs on** wybiera
workera; offline wiadomości czekają. Native/device login i proxy są obsługiwane przez
harness. Gateway nie wywołuje API modelu. Pełna decyzja
i ograniczenia: [bots-harness.md](bots-harness.md).

Lista modeli bota odczytuje tylko katalogi własnych i wspólnych workerów oraz
profil wskazanego dostawcy i instancji. Przypięcie workera zachowuje ten sam filtr
właściciela. Prywatna instancja innego użytkownika nie może służyć do tworzenia
bota ani do odczytu modeli niestandardowych. Lista kont MCP pomija katalogi
narzędzi i pobiera uprawnienia grupowo, z zachowaniem nazw nagłówków i grantów.

Tworzenie z pickera workera połączonego komputera zapisuje bota w gatewayu tego workera.
Edycja, archiwizacja i usuwanie z pozostałych komputerów są trasowane do tego domu.
Niedostępny gateway odrzuca zdalną akcję od razu; nic nie czeka na ponowne połączenie.

Kod: `apps/gateway/src/bots`, `apps/worker/src/bots`; kontrakty: boty UI i WorkerLink.

## Odczyt historii przez bota

Po wznowieniu sesji bot może korzystać z ostatnich wypowiedzi modelu. Po odbudowie
sesji Canopy przekazuje tyle najnowszych zapisanych wiadomości, ile mieści się
w budżecie wejścia. `read_conversation_history` pozwala wtedy odszukać starsze
wiadomości po fragmencie zapisanego tekstu, zawęzić wyniki do wiadomości z
załącznikami albo wczytać kolejne strony. Wynik zawiera rolę rozmówcy, źródło,
czas i identyfikatory wiadomości oraz załączników. Do modelu trafia maksymalnie
2 KiB tekstu na wpis, przy wyszukiwaniu jest to fragment wokół dopasowania.
Po znalezieniu wiadomości `message_id` pozwala czytać ją od początku w częściach
po 2 KiB. Kolejny odczyt podaje `page.next_offset` jako `offset`.

Prywatna tura właściciela może czytać dopuszczoną wspólną historię, także
potwierdzone wysyłki i zweryfikowane wyniki delegacji. Przy domyślnych uprawnieniach tura ze Slacka, Telegrama
lub Discorda może doczytać dopuszczone wiadomości i dostarczone odpowiedzi z
własnej rozmowy. Włączenie prywatnych uprawnień dla zewnętrznych rozmówców daje im również
dostęp do odczytu historii bota i potwierdzeń operacji w zakresie właściciela. Gateway
ponownie sprawdza widoczność przy każdej stronie i po odzyskaniu wywołania.
Narzędzie wymaga capability workera `bot_conversation_recovery_v1`. Izolowane
uruchomienia bez dostępu do wspólnej rozmowy nie dostają tego narzędzia.

Instrukcje bota korzystają z katalogu dostępnego w danej turze. Prace wymagające
dostępu do projektu bot zleca wątkowi, a wynik odczytuje przez `read_thread`,
jeśli ma do niego dostęp. Przyjęcie wiadomości przez wątek potwierdza jej
dostarczenie do kolejki lub aktywnej tury. Dostępność raportu określa osobne pole
wyniku `send_message`.

### Potwierdzenia operacji

Kiedy bot wraca do pytania o wcześniejszą operację, może użyć `read_bot_operation` z jej `operation_id`. Może też podać `turn_id` i przejrzeć dostępne wyniki tej tury stronami. Pole `page.next_before` jest kursorem następnej strony. Gateway uwzględnia aktualny dostęp do rozmowy, konektora lub delegowanego wątku oraz granicę historii po resecie. Do odbudowy wybiera ograniczoną liczbę wyników, z pierwszeństwem dla otwartych działań.

Potwierdzenie podaje identyfikatory, źródło, czas obserwacji i ostatni ustalony stan. Przy delegacji przyjęcie zlecenia, stan pracy i przekazanie raportu to osobne zdarzenia. Konektor może potwierdzić przyjęcie żądania przez `structuredContent.status = "accepted"`. Jeśli zapis się urwał lub jego wynik nie pozwala ustalić skutku, bot powinien sprawdzić stan u odbiorcy przed ponowną wysyłką. Odczyt historii sam nie uruchamia operacji.

## Szkice i załączniki w rozmowie

Szkic wiadomości bota jest zapisywany w bazie gatewaya (`bot_composer_drafts`),
osobno dla bota i właściciela. Obejmuje tekst, strukturalne wzmianki, cytaty
z komentarzami i identyfikatory wgranych plików. Web, desktop i mobile używają
tych samych RPC `GetBotDraft` / `SaveBotDraft`, z opóźnieniem zapisu 350 ms
i kontrolą rewizji. Zmiana Threads/Bots oraz nawigacja zachowują również trwające
uploady w pamięci sesji; po zakończeniu uploadu szkic zapisuje jego metadane w DB.
Nie używamy localStorage ani magazynu urządzenia. Niedokończony upload wymaga
ponownego dodania obrazu po zamknięciu aplikacji. Szkice wątków pozostają lokalne
w pamięci kompozytora; trwałość szkiców botów jest osobnym rozszerzeniem.

Wysyłanie zachowuje szkic do potwierdzenia gatewaya. Odrzucone żądanie i błąd
transportu nie kasują treści ani klucza idempotencji. Przyjęta wiadomość czyści
wyłącznie wysyłaną rewizję; nowszy szkic zapisany na drugim urządzeniu pozostaje.
Wyczyszczenie obejmuje tekst, wzmianki, cytaty i załączniki w tej samej transakcji
co przyjęcie wiadomości. Wspólny synchronizator web/desktop/mobile odrzuca odczyt
szkicu rozpoczęty przed potwierdzeniem wysłania, a następnie pobiera aktualny stan.
Opóźniona odpowiedź nie może przywrócić właśnie wysłanych plików.

Po powrocie do rozmowy, odzyskaniu połączenia lub pojawieniu się w historii
nowej wiadomości właściciela klient odświeża zapisany szkic. Odczyt w tle
nie zastępuje niezapisanych zmian ani trwającego przesyłania plików.
Jeśli właściciel zaczął pisać w pustym polu, a po wysyłce z innego urządzenia
na serwerze pozostał pusty szkic z nowszą rewizją, klient ponawia zapis
automatycznie. Przy rozbieżnych treściach zachowuje lokalną wersję w edytorze
i pozwala po jej skopiowaniu wczytać zapisaną wersję przez **Load saved draft**.

Bot przyjmuje wszystkie typy obsługiwane przez wątki: obrazy, tekst, kod, PDF,
archiwa i inne pliki binarne. Programy wykonywalne są odrzucane. Web/desktop
przyjmują je przez wklejenie, upuszczenie i **Attach files**; mobile przez
istniejący intake zdjęć i plików. Upload używa tych samych blobów, miniaturek,
podglądów i limitów co wątki (domyślnie 40 MiB na plik, 100 MiB i 10 plików
na wiadomość; ustawienia właściciela mogą je zmienić). Typ rozpoznajemy z bajtów.
Wiadomość może składać się z samych plików. Bot nie ma dostępu do dysku hosta;
narzędzia Files obsługują wyłącznie prywatny scratch rozmowy.

| Typ | Claude Agent SDK | Codex app-server | Grok ACP |
|---|---|---|---|
| PNG, JPEG, GIF, WebP oraz obrazy po wspólnej konwersji | natywne bloki `image` | natywne wejście `image` | natywne części `image`; CLI musi ogłaszać obsługę obrazów |
| Markdown, tekst, kod, JSON, CSV, HTML/SVG jako tekst i pozostałe UTF-8 | tekst w wejściu tury | tekst w wejściu tury | tekst w wejściu tury |
| PDF | natywny blok `document` z bajtami PDF | tekst wydobyty przez parser PDF | tekst wydobyty przez parser PDF |
| Nagrania audio | metadane i referencja | natywne wejście `audio` do 2 MiB na obsługiwany plik, z **Files** także odsłuch fragmentów | tak jak w Codexie, jeśli CLI ogłasza obsługę audio |
| Filmy | z **Files** klatki | z **Files** klatki i opcjonalnie dźwięk | z **Files** klatki i opcjonalnie dźwięk zgodnie z deklaracją CLI |
| Archiwa i inne pliki binarne | metadane i referencja do przekazania | metadane i referencja do przekazania | metadane i referencja do przekazania |

W Codexie decydują możliwości modelu. Analiza fragmentów wymaga FFmpeg i ffprobe
na workerze oraz dostępu do `read_attachment`. Dotyczy nagrań z bieżącej wiadomości.
[Szczegóły obsługi nagrań](bots-harness.md#obsługa-nagrań)

Tekst pliku jest oznaczony jako niezaufane dane: do 64 000 znaków na plik
i 128 000 łącznie na wejście. PDF w Codex/Grok: najwyżej 50 pierwszych stron,
bez OCR; błąd parsowania albo brak tekstu daje jawną notatkę i zachowuje
oryginał do przekazania. Przycięcie ma osobną notatkę. Każde wejście harnessu
dostaje wyłącznie bajty plików wysłanych z bieżącą wiadomością, także po odbudowie
sesji. Historia zachowuje referencje, nazwy, typy i rozmiary przy wcześniejszej
wiadomości, oznaczone jej identyfikatorem i czasem UTC. Gateway wysyła zawartość
wcześniejszego pliku na żądanie narzędzia.
Bot może znaleźć referencje przez `read_conversation_history` lub `list_attachments`.
Przy włączonym **Files** narzędzie `read_attachment` otwiera dozwolony plik według
identyfikatora. Model otrzymuje obraz, a w Codexie i Groku z obsługą dźwięku także obsługiwane nagranie audio do 2 MiB.
Dla obsługiwanego PDF lub tekstu otrzymuje ograniczony wyciąg. Pozostałe pliki można przekazać do wątku.
Gateway sprawdza bieżący dostęp do oryginału przy wywołaniu i pobraniu bajtów.
W turze z uprawnieniami prywatnego czatu bot może otworzyć udostępniony załącznik
ze wspólnej historii. Dotyczy to także zweryfikowanych zadań właściciela w tle
oraz dopuszczonych rozmów z komunikatorów i wymian między botami po włączeniu
`trustedRunPermissions`. Przy wyłączonym ustawieniu tura z komunikatora może
pobrać zawartość pliku tylko z własnej rozmowy. [Uprawnienia bota w różnych turach](#uprawnienia-bota-w-różnych-turach)
Otwieranie wcześniejszych plików wymaga capability `bot_conversation_recovery_v1`.
Wymagane capability workera:
`bot_images_v1` dla samych obrazów, `bot_files_v1` dla pozostałych plików;
starszy worker wymaga aktualizacji. `WORKER_LINK_PROTOCOL` pozostaje 1.

W trasach Slack Socket Mode gateway pobiera załączniki dopuszczonej wiadomości
przed uruchomieniem nowej tury. Wiadomości z plikami czekają na nową turę
zamiast dołączać do trwającej odpowiedzi samym tekstem. Pliki podlegają
ustawieniu **Files**, limitom Canopy i dostępowi aplikacji Slack. Niedostępny
plik daje notatkę w wejściu. Bot nadal otrzymuje treść wiadomości. Obrazy i
obsługiwane dokumenty używają tej samej ścieżki co pliki z prywatnej rozmowy.

Alternatywnie bot może pobrać plik po id narzędziem przyznanego konektora
Slack. Gateway wiąże referencję z wiadomością i turą, w której bot otrzymał
lub pobrał plik. Przy przekazaniu sprawdza dostęp do źródła. [Pobieranie plików ze Slacka](connectors.md#pobieranie-plików-ze-slacka)

### Przekazywanie do wątków

Wejście tury podaje identyfikator, nazwę, typ i rozmiar załącznika.
`list_attachments` pozwala odnaleźć pliki z wcześniejszych wiadomości tego
bota we wspólnej rozmowie, także starsze niż budżet wejścia. Gateway sprawdza
**Files**, właściciela, bota i dostęp do źródła załącznika. Izolowane tury
korzystają z plików własnej wiadomości. Właściciel udostępnia pliki szkicu
dopiero przez wysłanie wiadomości.
`start_thread` i `send_message` przyjmują opcjonalne `attachment_ids`.
Gateway ponownie sprawdza właściciela, rozmowę, duplikaty i bieżące limity
przed zgodą i przy wykonaniu. Zgoda jest tą samą zgodą co uruchomienie lub
wiadomość wątku, a karta wymienia nazwy, typy i rozmiary plików.

Akcja tworzy nowe referencje do istniejących blobów (bez uploadu modelu),
wiąże je z turą wątku i zapisuje wynik w jednej transakcji z fencingiem bota.
Wiadomość ma zwykłe załączniki, notatkę ścieżek i autora bota; worker pobiera
pliki zwykłym pipeline'em załączników. `send_message delivery=steer` używa
tych samych reguł capability i fallbacku do kolejki co wiadomość użytkownika.
Rozmowa bota dostaje trwałą notatkę „Sent report.pdf to “Thread””.
Przekazanie plików do wątku na innym połączonym komputerze jest jawnie
odrzucane przed zgodą i bez skutków ubocznych; wybierz wątek w domu bota.

Przeniesienie bota między komputerami obejmuje szkic, wgrane pliki szkicu,
pliki rozmowy i miniatury. Wymaga `remote_bot_composer_v1` na komputerze
docelowym; starsza wersja odmawia przeniesienia z instrukcją aktualizacji.
Pliki muszą zmieścić się w limicie transferu 40 MiB, tak jak pliki wątku.

## Zmiana modelu — ukryte przekazanie kontekstu

Prompt każdej tury podaje **aktualnego dostawcę, etykietę i id instancji, konkretne id
modelu oraz effort**. Wyjaśnia, że wcześniejsze odpowiedzi mogły pochodzić od innych
modeli. Pytany o swoją tożsamość bot ma podawać obecną konfigurację, także po przejściu
z Codexa na Groka; historia rozmowy nie określa tożsamości aktualnego wykonawcy.

Migracja **0045_bot_handoffs** dodaje ukryty rodzaj tury i `bot_handoff_notes`.
Numer **0044** zajmuje scalony z main kreator workerów. Nie dodajemy pól do
kontraktu ani elementów UI (zakres **740–759** pozostaje wolny).

Zmiana dostawcy, instancji, modelu lub effort przez `UpdateBot` albo zatwierdzone
`update_self` zapisuje handoff **w tej samej transakcji co konfigurację**. Utworzenie
bota, również przez innego bota, nie jest zmianą. Bot bez wcześniejszych tur nie
wymaga przekazania; już jedna przyjęta wiadomość użytkownika może zawierać istotny fakt.
Zmiana samej nazwy, persony czy polityki zgód nie tworzy handoffu.

Źródłem jest kopia **poprzedniej konfiguracji** wraz z etykietą instancji; nie kopiujemy
klucza ani URL endpointu. Runtime korzysta z aktualnych poświadczeń tej starej instancji.
Przekazanie działa w `bot_turns`, z tym samym lease, fencingiem, checkpointem i kolejką
co rutyny. Ma pierwszeństwo przed oczekującymi turami (również zatrzymanymi na zgodzie),
ale nie przerywa aktywnej tury z ważnym lease. Następne wiadomości i rutyny czekają
na notatkę. FIFO pomiędzy zwykłymi turami pozostaje zachowane.

Źródłowy model dostaje pełną widoczną historię jak zwykła tura, stare stałe instrukcje,
ostatnią notatkę przekazania i stan rutyn, przypomnień oraz obserwowanych wątków.
Dodatkowo dostaje audyt ostatnich **12 tur** (także ukrytych rutyn i wyników narzędzi),
do 6000 znaków na turę i 36000 łącznie: do 1000 znaków wejścia oraz ostatnich 8 kroków
po wejściu tej tury, do 500 znaków tekstu na krok. Pomijamy powtórzoną widoczną historię
z początku checkpointu. Stan rutyn/przypomnień/wątków ma osobne limity
8000/4000/2000 znaków. **Nie dostaje żadnych narzędzi**, nawet odczytowych. Próba ich
wywołania powoduje fallback, bez dispatchu. Notatka ma zachować pracę i otwarte wątki,
decyzje, preferencje i ton, poznane fakty, obietnice, intencję rutyn oraz następne kroki.

Notatka (maksymalnie **32000 znaków**) trafia wyłącznie do `bot_handoff_notes`, nigdy
do `bot_messages`. Nie tworzy statusu pisania, widocznej wiadomości, karty ani unread.
Każda kolejna tura dostaje ostatnią notatkę w system context jako
`Handoff from your previous model (<model>)`. Poprzednie notatki zostają w bazie do
audytu; nowy handoff dostaje ostatnią notatkę, aby przekazać wiedzę dalej. Notatka jest
historycznym kontekstem, nie upoważnieniem do działań ani źródłem tożsamości modelu.
Prompt każe kontynuować naturalnie, bez ogłaszania przekazania czy wspominania notatek,
chyba że użytkownik wyraźnie o nie zapyta.

### Limit, błędy i szybkie zmiany

Termin handoffu to **90 sekund od zmiany konfiguracji**, zapisane w bazie. Po terminie
anulujemy generację i zwalniamy kolejkę z notatką deterministyczną, także gdy model
ignoruje anulowanie. Restart nie odnawia limitu. Czas oczekiwania na już aktywną zwykłą
turę podlega jej dotychczasowemu limitowi 10 minut; handoff nie wydłuża go o nowe 90 s.
Niedostępna/usunięta stara instancja, odwołany klucz, nieistniejący model, pusta odpowiedź
lub błąd harnessu także uruchamiają fallback. Log i baza przechowują wyłącznie bezpieczny kod
`source_unavailable_or_failed` lub `deadline_exceeded`, bez treści błędu dostawcy.

Fallback nie wywołuje modelu. Składa stare instrukcje (3000 znaków), aktualny stan
rutyn/przypomnień/obserwacji (8000), poprzednią notatkę (9000) i wyciąg z ostatnich
60 wiadomości (11000; do 1200 na wiadomość). Wyciąg jest jawnie oznaczony jako niepełny.
Nie gwarantujemy bezstratnej pamięci przy bardzo długiej historii; dotychczasowy brak
kompakcji pełnej rozmowy może spowodować odrzucenie generacji i użycie fallbacku.

**A→B→C podczas oczekującego/aktywnego handoffu:** pozostaje jedna tura ze snapshotem
A. Nie tworzymy pustego przekazania z B, które jeszcze nie pracowało; notatkę z A
odbiera aktualny C. Unikalny indeks dopuszcza najwyżej jeden aktywny handoff na bota,
a blokada bota serializuje równoczesne zapisy ustawień. Jeśli notatka A jest już
zatwierdzona, następna zmiana tworzy zwykły łańcuch: B dostaje notatkę A i przekazuje ją
dalej. Restart przed odpowiedzią może powtórzyć koszt generacji; zapisany checkpoint
jest odtwarzany bez kolejnej generacji, nawet po wygaśnięciu terminu/usunięciu źródła.
Zapis notatki i zakończenie tury są jedną transakcją; PK `turn_id` gwarantuje jedną
notatkę na handoff, a fencing odrzuca spóźnioną odpowiedź starego wykonawcy.

Weryfikacja: `tests/integration/bot-handoff.test.ts` obejmuje kolejkę, starą/nową
konfigurację, niewidoczność, fallback, termin, usuniętą instancję, restart, łańcuch
i `update_self`. `bot-handoff.live.test.ts` przez CLIProxyAPI uczy bota Codex faktu,
przełącza go na Groka i sprawdza pamięć oraz aktualną tożsamość.

## Umiejętności bota

Każdy bot ma własną bibliotekę procedur. Po wspólnej pracy nad powtarzalnym zadaniem bot może sam zapisać sposób wykonania, a po korekcie właściciela poprawić istniejącą procedurę. Może też zrobić to na prośbę w prywatnym czacie. Akcja **Learn from this conversation** wstawia do kompozytora prośbę o wyciągnięcie kroków, poprawek, zmiennych danych wejściowych i przykładu oczekiwanego wyniku. Właściciel może ją uzupełnić przed wysłaniem.

Na przykład właściciel przygotowuje z botem raport wydania i prosi o pominięcie wycofanych zmian. Bot zapisuje tę regułę w procedurze raportu. Przy następnym wydaniu rozpoznaje zadanie po opisie i pobiera aktualne kroki. Właściciel może też wskazać procedurę po nazwie w instrukcji rutyny albo wyzwalacza.

- `list_skills` zwraca nazwy, krótkie opisy i rewizje. `read_skill` pobiera pełną treść wybranej procedury. Model używa jej z narzędziami i zgodami dostępnymi w bieżącej turze.
- `save_skill` tworzy procedurę lub zastępuje jej opis i instrukcje. Aktualizacja i `delete_skill` wymagają bieżącej rewizji. Bot może zachować do 64 procedur. Zmiana modelu bota zachowuje tę samą bibliotekę.
- Na prośbę właściciela `preview_skill` przekazuje zapisaną procedurę i przykładowe dane do osobnej generacji tekstu bez narzędzi. Bot może zestawić otrzymany wynik ze wzorcem w rozmowie. Kroki wymagające zewnętrznego źródła danych można w ten sposób sprawdzić na dostarczonym przykładzie.
- Uruchomienia z uprawnieniami prywatnego czatu mogą czytać, tworzyć, zmieniać, usuwać i wypróbowywać procedury. Po wyniku wątku gateway sprawdza pochodzenie delegacji na podstawie zapisanych wywołań i obserwacji. Zweryfikowana kontynuacja korzysta z aktualnej rewizji procedury i bieżącej polityki zgód bota. [Uprawnienia bota w różnych turach](#uprawnienia-bota-w-różnych-turach)

## Rutyny — cron działający w tle

Migracja **0039_bot_routines** dodaje `bot_routines` i pochodzenie rutyny na `bot_turns`.
Nowe pola istniejących komunikatów
zajmują **560–599**: `BotConversation.routines/reminders`, `BotApproval.routine_title`
oraz `Bot.owner_user_id/unread_count/last_read_seq`.
Rutyna ma tytuł, instrukcje, pięciopolowy cron, strefę IANA, opis angielski generowany
na serwerze przez `cronstrue`, enabled, daty utworzenia/zmiany/ostatniego i następnego
wykonania, licznik oraz krótki wewnętrzny wynik. Soft delete zachowuje audyt.

**Granice:** maksymalnie **20** nieusuniętych rutyn na bota (także wyłączonych), odstęp
co najmniej **15 minut**, sprawdzany przez wspólny `cronProblem`; `nextCronRun` zachowuje
reguły DST Bun. `create_routine` i `update_routine` przy pominięciu strefy używają
`UserSettings.timezone` (IANA, pole **620**), synchronizowanej ze strefą przeglądarki.
Tak samo działają narzędzia `create_schedule` i `update_schedule`. Jawna strefa IANA
ma pierwszeństwo; **UTC** jest wartością zastępczą tylko przy braku zapisanej strefy.
Prompt podaje strefę użytkownika, aktualny czas lokalny z offsetem i czas ISO UTC.
`schedule_wakeup.run_at` wymaga ISO z offsetem właściwym dla strefy użytkownika
w wybranym dniu (z uwzględnieniem DST). Panel podaje strefę zapisaną w rutynie;
zmiana strefy urządzenia sama nie przelicza istniejących rutyn i harmonogramów.
Rutyna zapamiętuje `nextHop` tury tworzącej; dalsze akcje i odpowiedzi zachowują limit
**8 hops**. Kolejne wystąpienie tego samego crona zaczyna od zapamiętanych hops,
nie od hops poprzedniego wykonania.

`create_routine`, `update_routine`, `list_routines`, `delete_routine` są w `tools/routines.ts`
ze statusami. Mutacje dotyczą wyłącznie własnego bota i działają atomowo z wynikiem
narzędzia w istniejącym `BotStore.action`. **Nie tworzą kart zgody**, również przy `always`.
Prompt i opisy narzędzi wymagają prośby lub jednoznacznie wyrażonego zamiaru człowieka;
wyniki narzędzi i wiadomości innych botów nigdy nie są takim upoważnieniem. Preferencję
„powiedz tylko gdy…” zapisujemy w instrukcjach, bez osobnych przełączników powiadomień.
Zweryfikowana prywatna tura w tle może użyć narzędzi zarządzania rutynami i `update_self` zgodnie z poleceniem właściciela.

### Trwałość i kolejka

Tick runtime'u w transakcji `BEGIN IMMEDIATE` wybiera bota i jego należne rutyny,
tworzy ukrytą turę i przesuwa `next_run_at` **w tej samej transakcji**. Klucz żądania
zawiera identyfikator rutyny i planowany termin. Restart gatewaya nie tworzy
drugiej tury tego samego wystąpienia. Wiele terminów po przestoju składa się w **jedno**
wykonanie; kolejny termin liczymy od aktualnego czasu. Jeśli wykonanie/follow-up tej
rutyny nadal czeka lub pracuje, przesuwamy termin bez tworzenia zaległej kolejki.
Jeden przebieg obsługuje do 100 botów, po jednym na transakcję; blokady nie obejmują
pozostałych botów podczas zapisywania wystąpień pierwszego.
Archiwalny/usunięty bot nie uruchamia rutyn. Wyłączenie lub usunięcie rutyny przerywa
także już zakolejkowane/aktywne tury i odrzuca ich oczekujące karty; fencing lease
uniemożliwia zatwierdzenie dalszych efektów starego wykonawcy. Efektu zdalnego, który
już wyszedł przed wyłączeniem, nie można cofnąć.

Rutyna jest zwykłą pozycją w trwałej kolejce `bot_turns`: jedna tura na bota,
FIFO względem wiadomości użytkownika, bez przeplatania narzędzi z drugą turą.
Zgoda lub pytanie w rutynie nie zatrzymuje kolejki: są
[parkowane](#parkowane-pytania-i-zgody) i widoczne z oznaczeniem
**From routine ‹title›**. Zaplanowane wystąpienie rutyny korzysta z ustawionych
grantów i bieżącej polityki zgód bota, w tym z jednorazowej zgody na wysyłkę do
lokalnego wątku o odrębnym zakresie.

### Parkowane pytania i zgody

Bezpośrednie pytanie `ask_user` w prywatnym czacie właściciela oraz pytanie lub
narzędzie wymagające zgody w przebiegu w tle tworzy kartę oznaczoną jako
zaparkowana (`bot_approvals.parked`, `BotApproval.parked`). Przebieg
w tle to tura rutyny lub wyzwalacza (także ich kontynuacje i odpowiedzi wracające do
nich), pobudka z prywatnej rozmowy (`wakeup:<id>`, sprawdzana w `bot_wakeups`) oraz
kontynuacja zaparkowanej karty (`parked:<id>`, sprawdzana w `bot_approvals`). Tury
rozmów zewnętrznych i odpowiedzi botów zachowują decyzje w turze źródłowej
(`bots/parked.ts`). Model od razu dostaje wynik `status: parked` i kończy turę.
Gateway dołącza jej odpowiedź do kart jako notatkę (do 4000 znaków), także gdy
właściciel zdecydował przed zakończeniem tury. Kolejna prywatna wiadomość
właściciela może zostać obsłużona, gdy karta nadal czeka na decyzję. Zgody na akcje
w prywatnej rozmowie czekają w turze, która o nie poprosiła.

Karta z przebiegu w tle pokazuje **From routine ‹title›** albo **From event trigger ‹title›**
(`BotApproval.routine_kind`) i dopisek **· Your answer starts a new run** albo
**· Your decision starts a new run**. Wybranie wiersza w **Waiting for you**
przewija rozmowę do karty. Sekcja obejmuje również pytania i zgody z prywatnego czatu. Decyzja właściciela zapisuje się w tej samej
transakcji co tura-kontynuacja z pochodzeniem przebiegu i kluczem `parked:<id karty>`.
Ponowienie decyzji zwraca zapisany wynik i nie tworzy drugiej kontynuacji.
Jeśli właściciel odpowie w prywatnym czacie przed końcem tury pytającej, karta
od razu pokazuje decyzję. Gateway publikuje wpis wznowienia po ostatniej
wiadomości tej tury, także przy zatrzymaniu jej przyciskiem **Stop**.
Kontynuacja dostaje pytanie lub proponowane działanie i decyzję. Notatkę przebiegu
dostaje przy starcie, gdy tura pytająca się skończyła. W prywatnym czacie
kontynuacja dostaje również początek pierwotnego polecenia (do 8000 znaków).

Zatwierdzone działanie wykonuje się wyłącznie w kontynuacji, przed modelem, zwykłą
ścieżką narzędzi z lease tej tury, bieżącymi grantami i polityką
(`bots/parked-resume.ts`). Wywołanie i jego zatwierdzenie, razem z zatwierdzonym
podglądem bota i wątkiem z ograniczoną widocznością, zapisują się w kontynuacji, więc
restart nie powtarza efektu. Wynik trafia do wejścia tury raz. Karty działań na plikach
bota nie są parkowane: kontynuacja dostałaby nowy workspace bez plików przebiegu, więc
przebieg czeka na decyzję jak dotąd. Po odpowiedzi na pytanie kontynuacja zawiera
treść karty do 32 000 znaków i pełną odpowiedź właściciela. Dzięki temu model może
odczytać również opcje z ostatniego pytania zestawu. Dla pozostałych decyzji skrót
karty ma do 8000 znaków. Kontynuacja rutyny ma uprawnienia przebiegu, który zapytał (zapis wątków
właściciela i notatek), ustalone po zweryfikowanych krawędziach `parked:` → karta → tura.
Kontynuacja pobudki zachowuje dostęp do wątków delegowanych tej pobudce. Powtórka
zaparkowanego przebiegu po restarcie zwraca wynik `parked` i nie wykonuje działania,
nawet gdy decyzja już zapadła. Odrzucenie albo edycja na karcie niczego nie wykonuje,
a kontynuacja dostaje decyzję lub poprawioną wersję jako niezaufany tekst.

Zaparkowane pytania pozostają dostępne do odpowiedzi lub odrzucenia także po
restarcie gatewaya. Dotyczy to również kart, które poprzednia wersja zapisała
z terminem i które nadal mają stan oczekujący. Zaparkowana zgoda wygasa po
24 godzinach według czasu bazy. Pętla kolejki oznacza ją jako wygasłą i tworzy
jedną kontynuację z tą informacją. Blokady bierze w tej samej
kolejności co odpowiedź właściciela (moduł, bot, tura, karta), więc obie się nie
zakleszczą. Wyłączenie lub usunięcie rutyny odrzuca jej zaparkowane karty bez
kontynuacji, a wyłączenie modułu Bots je wygasza i przerywa oczekujące kontynuacje.
Archiwizacja i usunięcie bota wygaszają je jak pozostałe karty. Przeniesienie bota na
inny komputer zabiera zakończone kontynuacje razem z ich kartami.

### Historia rutyny

Otwórz **Bot details → Routines** i wybierz **View history**
przy rutynie. Zobaczysz harmonogram, strefę czasową, instrukcje oraz przebiegi od najnowszego.
Wiersz podaje stan i czas rozpoczęcia (przed startem czas dodania do kolejki).
Jeśli zapisano początek i koniec pracy, pokazuje też czas trwania. Kontynuacje mają oznaczenie
**Follow-up**. Zwinięty wiersz pokazuje skrót wyniku lub błąd. Rozwiń przebieg, żeby odczytać
listę działań z ich stanami i do 4000 znaków ostatniej odpowiedzi bota, jeśli jest dostępna.
Zakończenie tury nie oznacza, że każda operacja się powiodła. **Show older runs** wczytuje
kolejną stronę. Wstrzymanie rutyny zachowuje dostęp do historii. Usunięcie rutyny usuwa ją z listy.

W prywatnym czacie pozostają wiadomości od bota, pytania i prośby o zgodę.
Web, Desktop i aplikacja mobilna pomijają wpisy o rozpoczęciu, zakończeniu, błędzie i przerwaniu rutyny
oraz jej kontynuacji. Zdarzenia wyzwalaczy i błędy komunikatora nadal są widoczne.
Klienci połączeni ze starszym gatewayem bez oznaczeń przebiegów
zachowują dotychczasowe wpisy na osi rozmowy. [Kontrakt historii](ui-api.md#historia-przebiegów-rutyny)

### Ukryty transkrypt i celowe efekty

`routine_id` i kopia tytułu na turze rozróżniają wykonanie w tle od rozmowy.
Gateway zapisuje wpisy przebiegu jako zdarzenia nadawcy `activity` rodzaju `event`.
Podgląd ostatniej wiadomości, licznik nieprzeczytanych, powiadomienia i historia dla modelu
pomijają te wpisy. Surowe wejście i wyniki narzędzi nie trafiają do widoku historii rutyny.

Model dostaje aktualne stałe instrukcje bota (jego obecną formę pamięci), ostatnie
**60 widocznych wiadomości** sprzed tej tury, kopię instrukcji rutyny, planowany/aktualny
czas, strefę, numer uruchomienia i poprzedni krótki wynik. Nie dokładamy poprzednich
ukrytych transkryptów do kolejnej tury. Odpowiedzi od botów, wyniki obserwowanych wątków
i pobudki utworzone w rutynie dziedziczą ukryte pochodzenie i instrukcje; wyłączona lub
usunięta rutyna nie przyjmuje tych follow-upów.

W rutynie `message_user(text)` przyjmuje wyłącznie tekst i zapisuje widoczną
wiadomość do właściciela w Canopy. Zapis i wynik narzędzia są atomowe i deduplikowane, także po
restarcie między efektem a checkpointem. Narzędzie nie wymaga dodatkowej zgody. Bez niego finalny
tekst modelu pozostaje ukryty. `send_bot_message`, działania w wątkach, rzeczywiste
pytania i karty zgody mają zwykłe widoczne efekty. O tym, czy jest powód powiadomienia,
decyduje model według instrukcji użytkownika; nie ma dodatkowych ustawień rutyny.

`bots.last_read_seq` trwale przechowuje odczyt właściciela. `Bot.unread_count` liczy
wyłącznie widoczne wiadomości bota do użytkownika powyżej tego numeru, w tym
`message_user`; ukryta tura nie zwiększa licznika. `MarkBotRead` przyjmuje `through_seq`,
sprawdza właściciela i monotonicznie potwierdza najwyżej istniejącą wiadomość.
W web/desktop otwarta rozmowa potwierdza odebrany snapshot w widocznej karcie.
Na telefonie odczyt potwierdza aktywny czat przy najnowszych wiadomościach.
Po potwierdzeniu aplikacja odświeża listę, a licznik znika przy zerze.
Alerty systemowe web i desktop oraz push na sparowany telefon o wiadomościach,
zgodach i pytaniach botów opisuje [notifications.md](notifications.md#push-na-ios-i-androidzie).

`BotConversation` przenosi aktualne rutyny i niedostarczone, nieanulowane jednorazowe
przypomnienia. Zmiana rewizji aktualizuje istniejący strumień `/api/bots/:id/events`,
bez przeładowania i bez technicznego wpisu w czacie. UI API pozwala odczytać przebiegi, włączyć, wyłączyć lub usunąć rutynę i anulować przypomnienie.
Tworzenie i edycja treści odbywają się przez rozmowę.

### Rutyna z odpowiedzi bota

**Bot details → Routines → Add routine** otwiera ten sam
formularz bez cytatu. Wpisz zadanie i wybierz, kiedy bot ma wysłać wynik.

Przy zapisanej odpowiedzi tekstowej w prywatnym czacie wybierz **More → Turn into routine**.
Na ekranie dotykowym, również w aplikacjach na iOS i Androida, przytrzymaj odpowiedź
i wybierz **Turn into routine** w menu wiadomości. Akcja pomija odpowiedzi w trakcie
pisania, wiadomości z komunikatorów i rozmowy archiwalne. Szkic zawiera cytat z początku
odpowiedzi jako przykład. Doprecyzuj zadanie, źródło aktualnych danych i warunek
powiadomienia w Canopy. Wybierz godzinę, strefę czasową oraz powtarzanie codziennie,
w dni robocze lub w wybrany dzień tygodnia. Początkowo formularz proponuje codzienny
raport o 9:00 w strefie urządzenia i powiadomienie po każdym przebiegu.

Po zmianie harmonogramu formularz sprawdza następny termin w wybranej strefie.
**Preview request** pokazuje pełny tekst prośby. Zamknięcie formularza, wysyłka
i jej ponowienie pozostawiają szkic wiadomości w czacie bez zmian. Jeśli w historii
widać już identyczną prośbę (z tym samym cytatem lub obie bez cytatu), ponowna wysyłka wymaga zaznaczenia
**Send this request again**. Dopiero **Send request** upoważnia bota do utworzenia rutyny przez
`create_routine`. Narzędzie nie pyta ponownie o zgodę na utworzenie. Cytat nie udziela
uprawnień, a kolejne przebiegi korzystają z aktualnych reguł bota bez jednorazowych
zgód z wcześniejszej rozmowy. Warunek powiadomienia jest instrukcją dla bota.

Potwierdzenie wysłania dotyczy wiadomości. Po utworzeniu rutyny jej faktyczny
harmonogram i kolejny termin widać w **Bot details → Routines**.
Jeżeli bot przetworzy prośbę po terminie z podglądu, gateway wyznaczy kolejne
przyszłe wystąpienie. [Wysyłka i ochrona przed duplikatami](ui-api.md#szkice-i-załączniki-botów)

### Panel rozmowy

Gdy bot korzysta z pulpitu lub zleci obsługę aplikacji w wątku, w czacie pojawia się [podgląd aplikacji](automation-tools.md#automatyczny-mini-preview).

- W webie i Desktopie od 1024 px podgląd jest w prawym panelu **Bot details**
  nad listą zleconych wątków. Przy zamkniętym panelu **Show app preview**
  w nagłówku rozmowy otwiera go na życzenie.
- W węższym oknie przeglądarki można przeciągać miniaturę po rozmowie
  i zmieniać jej rozmiar uchwytem w lewym dolnym rogu.
- Na iOS i Androidzie [pasek nad polem wiadomości](mobile.md#podgląd-automatyzacji-i-limity-kont)
  pokazuje wybrane zadanie. Dotknij go, aby włączyć obraz. **Open full screen**
  pozwala powiększać i przesuwać obraz bez sterowania aplikacją agenta.

Przy bezpośredniej pracy bota widać ostatnio używaną aplikację po udanej
operacji. Podgląd odświeża się najwyżej raz na sekundę, także na pełnym ekranie.
Zakończenie odpowiedzi lub utrata dostępu wyłącza obraz.

Przy pracy w wątku miniatura odbiera do 15 klatek/s w webie i Desktopie oraz do 10 klatek/s
na telefonie. Po powiększeniu obrazu na każdej z tych platform limit rośnie
do 60 klatek/s bez ponownego łączenia. Dla tej samej sesji i celu worker współdzieli przechwytywanie
z innymi widzami. Każdy widz potwierdza odbiór osobno. [Transport obrazu](protocol.md#interaktywny-podgląd-wątku)

Możesz przełączyć podgląd na inne trwające zadanie. Zwijanie wstrzymuje
przesyłanie obrazu. Agent nadal pracuje. Zakończenie zadania zamyka jego
podgląd. Po powrocie do czatu gateway ponownie sprawdza dostęp do źródła
w trwającej turze. W wątku może je potwierdzić także przez 15 sekund po zakończeniu
ostatniej akcji. Obraz nie trafia do historii rozmowy.

Podgląd dotyczy zadań z prywatnego czatu Canopy. Nie obejmuje rutyn,
komunikatorów, grup ani sesji korzystających z sejfu. Działa również dla
[obsługiwanych zadań na połączonym komputerze](linked-computers.md#podgląd-zleceń-bota).

W webie i Desktopie maskotka prywatnej rozmowy jest wyśrodkowana względem kolumny czatu, z nazwą i modelem poniżej. Podczas przewijania tekst wiadomości pozostaje ostry poniżej nagłówka i rozmywa się coraz mocniej w miarę zbliżania się do jego górnej krawędzi. W przeglądarce na telefonie maskotka i przyciski mieszczą się poniżej bezpiecznego obszaru ekranu.

Na `/bots/:botId` kliknięcie nazwy, awatara lub przycisku **Bot details** w nagłówku otwiera prawą kolumnę
336 px od `lg` (1024 px). Czat dostaje pozostałą szerokość. Preferencja desktopowa jest
w `localStorage` pod `canopy:bot-details:<owner_user_id>`, wspólna dla botów właściciela;
brak dostępu do storage nie blokuje UI. Poniżej `lg` przycisk otwiera istniejący `Dialog`
(dolny panel na telefonie); przy wejściu na telefon modal pozostaje zamknięty. Grupy
i podgląd wymian bot–bot nie dostają tego przycisku — rutyny należą do jednego bota.

Na iOS i Androidzie dotknięcie nazwy lub awatara otwiera [panel bota](mobile.md#panel-bota-i-historia-rutyn).
Historia zastępuje treść panelu. Przycisk **Routines** wraca do listy, a zamknięcie panelu do rozmowy.

Nagłówek łączy maskotkę, nazwę, model i przycisk **Edit bot**. Pod nim widać obecną
czynność bota, gdy jest dostępna. **Waiting for you** zbiera oczekujące pytania i zgody.
Kliknięcie przenosi do odpowiedniej karty w czacie. Dalej panel pokazuje
[zlecone wątki](#aktywność-zleconych-wątków), jednorazowe przypomnienia i rutyny.
Pierwsze trzy rutyny są widoczne od razu, w kolejności najbliższego terminu.
Wstrzymane rutyny trafiają na koniec. Wiersz pokazuje kolejny termin lub stan
wstrzymania, ostatni wynik, przełącznik i opcję usunięcia z potwierdzeniem.
**View history** otwiera [historię rutyny](#historia-rutyny).
Niżej są wyzwalacze zdarzeń i ustawienia **Finish check**.

Przegląd **componentize** wydzielił `BotDetailsLayout`, `BotDetailsPanel`, `DetailsSection`,
`RoutineRow` i `ReminderRow`. Ruch z **transitions-dev**: card resize + panel reveal,
z reduced motion; mobilny dialog korzysta ze wspólnego ruchu dolnego panelu.


## Wyzwalacze zdarzeń

Wyzwalacz uruchamia bota w tle, gdy w Canopy zajdzie zdarzenie, które bot jawnie
subskrybuje. Zastępuje rutynę, która co kilkanaście minut sprawdza, czy coś się
zmieniło. Bot bez wyzwalacza nie dostaje żadnych zdarzeń.

### Model danych

Wyzwalacz jest wierszem `bot_routines` z `kind = 'trigger'` (migracja **0229**):
bez crona, z typem zdarzenia (`event`), filtrem (`filter`), rewizją z czasem jej
ostatniej zmiany (`revised_at`). Pole `auto_paused` zachowuje stan reguł wstrzymanych
przez dawny limit godzinowy. Tury wyzwalacza mają `routine_id`
tego wiersza. Dzięki temu pochodzenie, ukryty transkrypt, delegowanie, raporty
obserwowanych wątków, [parkowanie](#parkowane-pytania-i-zgody), zatrzymanie
i przeniesienie działają jak w rutynach. Listy i narzędzia rutyn pomijają wiersze
wyzwalaczy. Bot ma najwyżej 20 nieusuniętych wyzwalaczy, osobno od 20 rutyn.

Katalog typów i walidacja filtra są w `@canopy/domain/bot-triggers`. Filtr ma:

- jeden typ zdarzenia z zamkniętej listy, bez wzorców;
- `scope`: identyfikatory zasobów według rodzaju. Każdy typ wymaga co najmniej jednego
  konkretnego zasobu, a pusty zakres jest błędem. Najwyżej 20 identyfikatorów.
  Identyfikatory w jednym rodzaju łączy „lub”, różne rodzaje „i”;
- `where`: warunki `eq`, `in`, `gte`, `lte` na polach typu, bez wolnego tekstu;
- `exclude_own` (domyślnie włączone).

Opóźnienie wynosi zawsze 0 sekund. Dotyczy to także wcześniej zapisanych reguł,
niezależnie od dawnych wartości `coalesce_seconds` i `max_turns_per_hour`.
Gateway sprawdza przy zapisie i włączeniu, że zasoby należą do właściciela i istnieją.
Opis zwykłym językiem, np. „When a thread turn finishes in project canopy, if status
is failed”, powstaje na serwerze i trafia do `schedule_text`.

| Typ | Źródło | Zakres | Pola |
| --- | --- | --- | --- |
| `thread.turn_finished` | `turns`: `completed`, `failed` albo `interrupted` nie przez użytkownika | projekt, worker, wątek | `status`, `thread_origin` |
| `thread.needs_input` | `interaction_requests`: nowa prośba `pending` do człowieka | projekt, worker, wątek | `kind`, `tool_name` |
| `pr.checks` | `pr_check_notes`: notatka jawnej (`watch_pr_checks`) lub automatycznej obserwacji CI PR-a powiązanego z wątkiem | projekt, repozytorium, PR | `event` (`failure`, `each`, `complete`, `ended`), `reason`, `failed_count`, `automatic` |
| `schedule.run` | `schedule_runs`: wystąpienie pominięte (`missed`, `running`) lub wygasłe oraz koniec tury z `schedule_runs.turn_id` | harmonogram, projekt | `phase` (`skipped`, `expired`, `finished`), `status` |
| `provider.limit` | `provider_usage`: wzrost `usedPercent` okna względem poprzedniej obserwacji tego samego konta, konfiguracji i resetu | worker i profil `<harness>/<id>` natywnej instancji (oba wymagane) | `window` (wymagane), `used_percent` (wymagany sam próg `gte`) |
| `habit.suggested` | `memory_habits`: stan `pending` (nowy albo nowa rewizja) | projekt (wymagany) | brak |

Wątki i harmonogramy delegowane z rozmowy zewnętrznej (`memory_audience`
`conversation:…`) nie emitują zdarzeń. Typy wątków, CI i harmonogramów wymagają
włączonych modułów Bots i Threads. Zdarzenie harmonogramu niesie wątek docelowy, a koniec
uruchomienia także turę i jej `hops`.

Zakończone CI z błędami to `event = complete` z `failed_count > 0`, a konflikt to
`event = ended` z `reason = conflict`. Samo powiązanie PR-a bez obserwacji nie daje
zdarzeń. Próg `gte` na `used_percent` pasuje tylko wtedy, gdy poprzednia obserwacja
była poniżej progu i powstała po bieżącej rewizji wyzwalacza, więc obserwacja sprzed
subskrypcji nie jest punktem odniesienia. Okno z danym resetem zgłasza się raz na
rewizję (`context.once`, z długością okna; potwierdzenia w `bot_trigger_receipts` do resetu
okna albo zmiany rewizji), także gdy użycie spadnie i znów przekroczy próg. Okna o tym samym
kluczu i różnej długości są osobnymi zdarzeniami, a okno po resecie niczego nie zgłasza. Profil to
`<harness>/<id>`, więc instancje Claude i Codexa o tym samym id są różnymi profilami.
Limity dostawcy raportują dziś natywne instancje Claude i Codexa. Zdarzenie
współdzielonego workera trafia osobno do każdego właściciela, którego wyzwalacz wskazuje
profil i który widzi jego użycie tak jak widok użycia (migracja **0231**; zdarzenia są
unikalne per właściciel).
`provider.limit` i `habit.suggested` nie mają historii, więc ich utworzenie zawsze
wymaga karty.

### Zapis, dopasowanie i tura

Zakres projektów bota ogranicza zasoby używane w filtrach, historię szacunku
i zdarzenia dopasowywane do wyzwalaczy. Gateway ponownie sprawdza zakres
przy zamknięciu partii oraz przed pierwszym uruchomieniem i wysłaniem tury.
Przy wybranych projektach wejście tury wymienia tylko aktualnie dostępne
zdarzenia i podaje ich liczbę. Wyzwalacz limitu profilu pozostaje niezależny od
projektów.

1. Wyzwalacz SQLite tabeli źródłowej zapisuje zdarzenie przez widok
   `canopy_bot_trigger_occurrence` w tej samej transakcji co zmiana źródła.
   Gateway wyszukuje w `bot_trigger_scopes` włączone wyzwalacze, których zakres
   obejmuje zasób zdarzenia.
   Jeśli znajdzie co najmniej jednego kandydata, zapisuje w `bot_trigger_events`
   identyfikatory zasobów, pola zdarzenia oraz identyfikatory i rewizje wyzwalaczy.
   Wiersz nie zawiera treści. Wiersze zakresów istnieją
   tylko dla włączonych, niewstrzymanych wyzwalaczy.
2. Pętla kolejki bota (`bots/trigger-matcher.ts`) bierze porcję zdarzeń właściciela
   pod blokadą modułu; przy wyłączonych Bots je usuwa. Zdarzenie zapisane przed ostatnim
   przełączeniem modułu (`bot_trigger_generations`), także w transakcji zatwierdzonej po
   nim, jest odrzucane. Kandydatów blokuje raz,
   w kolejności id, przed odczytem rewizji. Rozważa wyłącznie kandydatów z rewizją równą
   zapisanej, więc wyzwalacz utworzony lub zmieniony po zapisie zdarzenia go nie dostanie.
   Zdarzenie kandydata, którego bot jest zamrożony przez nierozstrzygnięte przeniesienie,
   czeka (`held_until`): wycofanie je dopasuje, zatwierdzenie odrzuci.
   Pomija tury obserwowane przez bota (ich raport przychodzi z obserwacji, także po
   dostarczeniu), a przy `exclude_own` także wątki uruchomione przez niego i tury z jego
   wiadomością (wejście lub steer). Partia zawiera identyfikatory dopasowanych zdarzeń i nazwy
   ich zasobów. Mieści do 50 zdarzeń. Nadmiarowe zdarzenia pozostają w trwałej kolejce
   źródłowej do obsłużenia w następnej partii.
3. Gdy bot jest wolny, gateway od razu kolejkuje turę z pierwszym aktualnym zdarzeniem. Przed decyzją ponownie
   odczytuje partię pod blokadami w kolejności moduł, bot, wyzwalacz, partia.
   Zdarzenia, które przyszły do wolnego bota, zachowują osobne tury, także przy
   odczycie kilku zdarzeń w jednym cyklu kolejki. Dopasowania do jednej reguły
   zebrane w czasie tej samej tury bota trafiają do wspólnej partii. Dotyczy to
   również tury uruchomionej przez inny wyzwalacz. Po zwolnieniu bota taka partia może uruchomić jedną turę.
   Wyzwalacz pozostaje aktywny niezależnie od liczby przebiegów w ciągu godziny.
   Przed utworzeniem tury gateway usuwa z partii
   zdarzenia, których zasób nie jest już właściciela lub nie jest widoczny, z usuniętych,
   przeniesionych lub zarchiwizowanych wątków, rozwiązane prośby, przejrzane nawyki oraz
   zdarzenia typów wątków przy wyłączonym module Threads. Pusta partia nie uruchamia
   modelu. Zdarzenia minionych wystąpień harmonogramu są aktualne także po jego
   zakończeniu. Zdarzenie limitu wymaga, by właściciel nadal widział użycie tej pary worker
   i profil. To samo sprawdzenie powtarza się przy pierwszym uruchomieniu tury: tura
   czekająca w kolejce dostaje tylko aktualne zdarzenia, z instrukcjami i opisem
   wyzwalacza z chwili utworzenia tury (`bot_trigger_batches.snapshot`), a bez nich kończy
   się bez wywołania modelu („Nothing left to report”). Tura wznowiona po restarcie lub
   odpowiedzi odzyskuje się jak zwykle. Tura bota z harnessem czeka, aż jej worker będzie
   miał połączenie botów z którąkolwiek bramą (`worker_connections.bot_presence_until`);
   worker połączony bez harnessu botów albo zarchiwizowany lub odwołany kończy turę błędem
   konfiguracji. Pod swoją dzierżawą
   tura sprawdza zdarzenia jeszcze raz tuż przed zapisaniem pierwszej komendy: po zmianie
   zaczyna od nowa z aktualnymi zdarzeniami, a bez nich kończy się jak przebieg bez wyniku,
   bez wywołania modelu. Komenda tury wyzwalacza ma własny identyfikator. Przy pierwszym
   wysłaniu ta sama transakcja sprawdza zdarzenia i zapisuje decyzję: `delivered` przed
   wysłaniem ramki albo `failed` z `TRIGGER_SUPERSEDED`, gdy zdarzenia się zmieniły.
   Odrzucona komenda nigdy nie wychodzi, traci treść (`payload_pruned_at`), a przebieg zaczyna
   od nowa z nową komendą i aktualnymi zdarzeniami albo kończy się bez wyniku. Komenda wysłana
   wcześniej jest odzyskiwana bez zmian. Brama, która nie może wysłać komendy tury bota przez
   brak zdolności workera, kończy ją błędem `BOT_WORKER_OUTDATED`, więc tura nie czeka
   w nieskończoność; odmawia tylko bieżąca rejestracja workera (`worker_connections.epoch`)
   i tylko dla komendy, której żadne połączenie jeszcze nie próbowało wysłać. Każda komenda
   tury bota przekazana do połączenia jest od razu zapisana jako `delivered`, także przed
   potwierdzeniem workera. Tura bota czekająca na workera (także na potwierdzenie
   przerwania poprzedniej tury), który został w międzyczasie zarchiwizowany albo odwołany,
   kończy się błędem konfiguracji (sprawdzane co 5 s): otwarta komenda dostaje
   `BOT_WORKER_REMOVED`, a tura harnessu, której start worker już potwierdził, kończy się
   jako `FAILED` z tym samym kodem, bo taki worker nie może jej już wykonać ani zgłosić wyniku.
   Wynik końcowy zapisany wcześniej zostaje. Zdarzenie limitu musi też pochodzić z bieżącej
   konfiguracji workera, a jego okno nie może być już zresetowane według zegara botów.
4. Gateway porównuje `hops` wyzwalacza z najwyższym `hops` źródła powiększonym o jeden.
   Większą z tych wartości przypisuje turze. Jeśli przekracza ona limit przeskoków
   szyny agentów, gateway odrzuca partię. Tura ma klucz `trigger:<id>:<partia>`
   oraz wejście z instrukcjami, opisem filtra i listą zdarzeń oznaczoną jako niezaufane dane.

Zmiana, wyłączenie albo włączenie podnosi rewizję i porzuca otwarte partie. Wyłączenie
i usunięcie przerywają tury wyzwalacza i odrzucają jego zaparkowane karty. Wyzwalacz
wstrzymany przez dawny limit pozostaje w pauzie także po edycji. Aby go wznowić,
właściciel musi go jawnie włączyć.
Wyłączenie i włączenie modułu Bots usuwa zapisane zdarzenia i porzuca otwarte partie,
a wyłączenie przerywa też oczekujące tury wyzwalaczy. Niedostarczona partia wygasa po
24 godzinach. Po 14 dniach gateway sprząta zamknięte partie, także bez nowej pracy bota.
Partię oczekującej lub trwającej tury zachowuje do jej zakończenia. Jeśli tura zleciła
pracę lub utworzyła kontynuację, gateway usuwa zdarzenia i migawkę partii, a zachowuje
potwierdzenie dostarczenia potrzebne do sprawdzenia pochodzenia dalszych tur.
Pozostałe zamknięte partie usuwa w całości.

Tura wyzwalacza jest ukrytym przebiegiem w tle, jak rutyna. Prompt nazywa ją „event trigger”.
Po potwierdzeniu pochodzenia wyzwalacza gateway udostępnia botowi narzędzia, pamięć i wątki
na zasadach prywatnego czatu właściciela. Początkowe wejście modelu zawiera zdarzenia z bieżącej partii.
Filtr, zakres projektu i wykluczenia własnej pracy bota nadal określają, które zdarzenia uruchomią turę.
[Uprawnienia bota w różnych turach](#uprawnienia-bota-w-różnych-turach)

### Narzędzia

| Nazwa | Działanie | Zgoda |
| --- | --- | --- |
| `list_trigger_event_types` | Katalog typów, rodzajów zakresu, pól i wartości | R |
| `preview_trigger` | Walidacja filtra, opis i szacunek z ostatnich 7 dni, bez zapisu. Wymaga uprawnień prywatnego czatu | R |
| `create_trigger` | Nowy wyzwalacz. Gateway sprawdza uprawnienia tury przed pokazaniem karty | Karta przy szacunku powyżej 10 przebiegów w dobie albo bez pełnej historii, także w Full auto |
| `update_trigger` | Zmiana z wymaganą `revision`; `enabled` wstrzymuje lub wznawia | Jak wyżej, gdy zmienia typ, filtr lub instrukcje włączonego wyzwalacza albo go włącza |
| `list_triggers` | Własne wyzwalacze z licznikami z 7 dni | R |
| `delete_trigger` | Usunięcie i przerwanie tur | Bez karty |

Szacunek (`estimateRuns`) podaje górną granicę liczby tur dla dopasowań z ostatnich
7 dni, z uwzględnieniem wykluczeń własnej pracy bota. Zakłada, że bot jest wolny
przy każdym dopasowaniu. Każde zdarzenie liczy jako osobną turę w chwili jego wystąpienia.
Największa liczba dopasowań w dowolnych kolejnych 24 godzinach decyduje o wymaganej
zgodzie. Typ bez historii albo źródło bez faktów
starszych niż 7 dni (np. nowa instalacja) zwraca „No full history…”, nigdy zero.
Wywołanie ponawiane, gdy jego karta czeka, używa szacunku z pierwszej próby.

UI API: `SetBotTriggerEnabled` i `DeleteBotTrigger`, z trasowaniem do domu bota na
połączonych komputerach. **Bot details** w web/desktopie (`TriggerRow`) i na telefonie
(`BotTriggers`) ma sekcję **Event triggers** obok rutyn: tytuł, opis filtra, liczbę
zdarzeń i przebiegów z 7 dni albo stan pauzy (również dla reguł wstrzymanych przez dawny limit),
ostatni przebieg, przełącznik i usunięcie z potwierdzeniem. Pusty stan podaje przykład
prośby. Tworzenie i edycja odbywają się w rozmowie z botem. BFF web ma trasę
`/api/bots/:botId/triggers/:triggerId` (PUT, DELETE). `BotConversation.triggers` przenosi wyzwalacze z licznikami.
Przeniesienie bota dostarcza wyzwalacze wyłączone, bez zakresów, bo wskazują zasoby
źródłowego komputera. Po wskazaniu lokalnych zasobów właściciel włącza je ponownie.
Bot z wyzwalaczami (także usuniętymi) przenosi się tylko na komputer z możliwością
`move_bot_triggers_v1`. Konsolidacja gatewayów przenosi zakresy razem z wyzwalaczami,
pomija kolejki zdarzeń, partii, generacji i potwierdzeń, a import historii nie budzi
wyzwalaczy celu (wyzwalacze bazy celu są na ten czas wyłączone). Projekt
scalony z istniejącym dostaje zachowane id w zakresach i filtrach wyzwalaczy.

Testy: `tests/integration/bot-event-trigger-sources.test.ts` (CI, harmonogram i rozmowa
zewnętrzna, próg limitu z punktem odniesienia i tożsamością profilu, współdzielony worker,
nawyk), `tests/integration/bot-event-triggers.test.ts` (zakres i walidacja, składanie
w jedną izolowaną turę podczas pracy bota, wyścig rewizji, własne i obserwowane tury,
wyłączenie wyzwalacza, ponowny odczyt partii pod blokadą, tura z nieaktualnymi
zdarzeniami, przełączenie modułu, odczyt wątku rozmowy zewnętrznej, karta w Full auto),
`tests/integration/bot-parked-interactions.test.ts` oraz asercje przeniesienia
w `computer-moves.test.ts`.

## 1. Decyzja o wykonaniu

Runtime bota to **oficjalny harness na przypiętym workerze**. Wszystkie trzy
rodziny providerów obsługują instancje `native` i proxy. Harness korzysta z loginu
wybranej instancji. Przy natywnym logowaniu Codexa poświadczenia trafiają przez
lokalne RPC do pamięci izolowanego procesu bota. Proxy trafia do oficjalnego CLI, a nie klienta HTTP Canopy.
Nie uruchamiamy harnessów na hoście gateway.

Bez zapisanego workera pierwsza tura w lokalnym gatewayu desktopu preferuje jego
worker obsługujący instancję. Gateway serwerowy wybiera pierwszy dostępny worker
online z obsługą harnessu botów i dostępną instancją; wybór zostaje zapisany. Brak kandydata
daje `Waiting for a worker`; offline przypiętego workera daje `Waiting for ‹worker›`.
Nie ma automatycznego failoveru. Istniejące boty zachowują identyfikatory i historię;
następna tura tworzy ukrytą sesję na podstawie transkryptu gatewaya.

**Runs on** w ustawieniach pozwala zmienić przypięcie. Gdy żaden worker nie ma
instancji, UI kieruje do ustawień providerów: włącz instancję na workerze, zainstaluj
CLI i zaloguj się. Wyłączenie instancji na już przypiętym workerze daje błąd
konfiguracji z wyborem ustawień lub innego workera, bez cichego przenoszenia sesji.
Zmiana przypięcia dotyczy kolejnej tury. Aby użyć innego workera dla wiadomości
oczekującej offline, zatrzymaj odpowiedź, zmień Runs on i wyślij wiadomość ponownie.

Grok ma prywatne sesje per bot i instancja, wznawiane przez `session/load`.
Curated profil oraz `--tools search_tool,use_tool` usuwają lokalne narzędzia,
pozostawiając obsługę MCP. Proces nie dziedziczy skilli, launch args ani MCP
urządzenia. Każdy callback zgody ACP jest odrzucany; zgody narzędzi Canopy pozostają
w gatewayu. Jawna reguła `MCPTool(canopy__*)` przepuszcza transport Canopy przed
callbackiem. Codex analogicznie ustawia `default_tools_approval_mode="approve"`
wyłącznie dla serwera Canopy; jego wewnętrzne `approvalPolicy="never"` nie jest
ustawieniem bota. Szczegóły odmów i granicy zgód: [bots-harness.md](bots-harness.md#narzędzia-i-granica-bezpieczeństwa).
Utrata sesji odtwarza kontekst bez ponawiania historycznych narzędzi.
Czytnik własnego `updates.jsonl` Groka odzyskuje tekst i zapisany koniec tury po awarii.
Przy składaniu odpowiedzi gateway zapamiętuje identyfikatory itemów wykluczonych
z wiadomości bota, w tym rozumowania. Zdarzenia rozumowania pozostają w dzienniku
harnessu.

### Podsumowanie i nowa sesja

W prywatnym czacie bota akcja **Summarize conversation** prosi o potwierdzenie.
Worker czyta wiadomości chronologicznie i przygotowuje podsumowanie w języku rozmowy.
Instrukcja podsumowania rozdziela tematy. Dla każdego z nich model ma zachować
aktualne identyfikatory, poprawki, odwołane decyzje oraz warunki pozostałych zadań.
Podsumowanie pomaga wrócić do tematu. Nie upoważnia do ponownego wykonania akcji.
Przy długiej historii worker przekazuje poprzednie podsumowanie wraz z kolejną porcją wiadomości.
Model działa w sesji bez narzędzi. Może pominąć szczegóły, dlatego przed potwierdzeniem
warto zachować treści potrzebne później w dosłownej postaci.

Gateway zastępuje wybraną historię dopiero po otrzymaniu kompletnego podsumowania.
Model dostaje tekst rozmowy oraz nazwy załączników. Podsumowanie otwiera nową prywatną sesję. Wiadomości przyjęte po rozpoczęciu operacji
pozostają w rozmowie. Błąd modelu zachowuje dotychczasowe wiadomości. W razie
utraty połączenia ponowienie tego samego żądania sprawdza jego zapisany wynik.
Kolejna sesja korzysta z nowego kontekstu. Rozmowy w komunikatorach zachowują
własne wiadomości i po tej operacji nie dostają prywatnego podsumowania właściciela.

### Izolowane generowanie tekstu i dowód dla sesji botów

Repozytorium używa izolowanych SDK do generowania tytułów
([thread-titles.md](thread-titles.md)). Testy izolacji korzystają z przypiętej wersji
Claude Agent SDK i zainstalowanego Codex CLI, bez aktualizacji zależności.

- Claude: `tools: []`, `allowedTools: []`, odmowa w `canUseTool`, `settingSources: []`,
  własny system prompt, `mcpServers: {}`, `strictMcpConfig: true`, brak pluginów,
  wyłączone hooki, katalog testowy przez `@canopy/testing`, brak zapisu sesji.
  To lista narzędzi bazowych jest pusta; samo `allowedTools` nie byłoby takim dowodem.
- Codex: `model_catalog_json` z `shell_type: "disabled"`,
  `apply_patch_tool_type: null`, `experimental_supported_tools: []`,
  `tool_mode: "direct"`, `multi_agent_version: null`; ponadto `web_search="disabled"`,
  `agents.enabled=false`, `tools.update_plan.enabled=false`,
  `tools.experimental_request_user_input.enabled=false`,
  `features.shell_tool=false`, `features.apply_patch_freeform=false`,
  `features.view_image=false`, `features.multi_agent*=false`, `features.apps=false`,
  `features.js_repl=false`, `features.code_mode*=false`, `features.tool_search=false`,
  `features.plugins=false`, `features.goals=false` oraz pozostałe wyłączenia
  z `codexTextOverrides`. Wątek: `dynamicTools: []`, `environments: []`,
  `project_doc_max_bytes: 0`, `mcp_servers: {}`, ephemeral, osobny `CODEX_HOME`.
  Sandbox `read-only`, zatwierdzenia `never`, sieć sandboxa wyłączona — to dodatkowa
  ochrona, **sam read-only sandbox nadal pozwalałby czytać pliki przez shell**.
- `apps/worker/src/providers/generate-text.test.ts`: prawdziwy CLI każdego dostawcy
  dostaje polecenie uruchomienia `ls`; kontrolowany endpoint przechwytuje żądanie
  modelu i potwierdza pustą listę `tools`. Test Codexa sprawdza również przyjęcie
  konfiguracji przez `--print-startup-config`. Samo przyjęcie kluczy nie dowodzi
  usunięcia narzędzi; dowodem jest żądanie do modelu.
- `tests/integration/text-generation.live.test.ts`: oba SDK przez CLIProxyAPI
  odpowiadają `NO_LOCAL_TOOLS` na prośbę o lokalne `ls`; brak trwałych wątków,
  transkryptów i dziennika komend generacji.

Powyższe ustawienia opisują generowanie tekstu bez narzędzi. Sesje botów zachowują
transkrypt i dodają wyłącznie Canopy MCP; szczegóły oraz dowód listy narzędzi
rzeczywistych CLI zawiera [bots-harness.md](bots-harness.md).

W wycofywanym wariancie B brak lokalnych możliwości wynika dodatkowo z konstrukcji: gateway nie
uruchamia procesu dostawcy, a wysyłane schematy są wyłącznie funkcjami z jawnej listy.
Nie wysyła narzędzi hostowanych dostawcy (shell, wyszukiwanie, code interpreter).
Wywołanie nieznanej funkcji zwraca błąd, nie uruchamia dynamicznego dispatchera.

## 2. Dane i jedna rozmowa

Migracja **0031_bots** (po scaleniu `0030_bus_notify_delivery` z main) jest addytywna. Wybrano osobny schemat tabel. Obecne `threads`
wymagają projektu, mają reguły główny/boczny, placement, fork i szynę z relacją rodzica.
Sztuczny projekt i ukryty wątek gateway naruszałyby semantykę niezależnej sekcji Bots.
`runtime='gateway'` pozostaje w schemacie Threads dla przyszłych agentów projektowych.

| Tabela | Rola |
|---|---|
| `bots` | Właściciel, konfiguracja (nazwa, kształt, kolor, instancja/model/effort, persona, polityka zgód), rewizja rozmowy, status, archiwizacja i soft delete. Sam `bot_id` jest identyfikatorem jedynej rozmowy z człowiekiem. |
| `bot_turns`, `bot_messages` | Trwałe wejścia i kolejka, checkpoint modelu, hops, lease z tokenem; wiadomości z nadawcą, adresatem i opcjonalną wymianą. Unikalne `(bot_id, client_request_id)` oraz `(turn_id, message_key)` deduplikują zapis. |
| `bot_tool_calls`, `bot_approvals` | Jawne schematy narzędzi, argumenty i wynik wewnętrzny; trwałe zatwierdzenie albo pytanie z odpowiedzią. Dane techniczne nie trafiają do zwykłej osi czatu. |
| `bot_mcp_servers`, `bot_mcp_connections` | Rejestr właściciela, URL, transport, włączenie, odwołania do zaszyfrowanych nagłówków; relacja przypisania serwera do botów. |
| `bot_thread_watches`, `bot_wakeups` | Outbox wyników tur workerów i jednorazowych pobudek własnego bota; dostarczenie i nowa tura zatwierdzane razem. |

Przypięcia są ustawieniem użytkownika: `SidebarSettings.pinned_bot_ids`, pole **350**.
Nie są stanem bota. Inne nowe komunikaty mają własny plik proto; nie zajmują numerów
dotychczasowych komunikatów. Tury workera uruchomione przez bota mają `trigger='bot'`,
`bot_call_id` i dodatnie `hops`, żeby przejście przez worker nie zerowało łańcucha.

Migracja **0034_bot_archive** dodaje `bots.archived_at` (po scalonej z main `0033_bot_mentions`). Archiwizacja zachowuje konfigurację,
rozmowę i niedostarczone pobudki; soft delete nadal używa `deleted_at`. Nowe pola istniejących
komunikatów zajmują zarezerwowany zakres: `Bot.archived`, `ListBotsRequest.include_archived`
i `BotMessage.setting_changes` mają numer **430** w swoich komunikatach.

## 3. Wykonanie i odtwarzanie

1. Przyjęcie wiadomości zapisuje wejście, turę i wiadomość czatu w transakcji; ACK
   następuje po commicie. Powtórzenie tego samego `client_request_id` zwraca tę samą turę.
2. Gateway przejmuje najstarszą niezakończoną turę bota w transakcji `BEGIN IMMEDIATE`.
   Jedna rozmowa ma najwyżej jednego wykonawcę. Lease trwa 30 s i odnawia się co 5 s.
   Token lease i jego ważność są sprawdzane przy każdym zapisie checkpointu lub wyniku.
3. Komenda harnessu trafia do trwałego outboxa. Worker zapisuje zdarzenia w journalu
   przed publikacją; gateway deduplikuje je i potwierdza po commicie. Wywołanie MCP
   przechodzi przez szynę z identyfikatorem bota i tury, kontrolą właściciela,
   przypięcia workera i lease. Zatwierdzone wyniki są odczytywane zamiast wykonywane.
   Przed wysłaniem `botFile` dla `list_files`, `read_file`, `write_file` i `delete_file`,
   sprawdzeniem katalogu dla `add_workspace` lub `update_workspace` oraz przygotowaniem
   worktree dla `start_thread` lub `fork_thread` gateway sprawdza w krótkiej transakcji
   właściciela, dzierżawę tury, uprawnienia i zapisany wynik wywołania. Powtórzenie
   zakończonego wywołania zwraca ten wynik. W pozostałych przypadkach worker wykonuje RPC
   poza transakcją. Druga transakcja ponownie sprawdza dzierżawę, dostęp i wynik przed
   zatwierdzeniem zmian. Po odmowie gateway rezerwuje do bezpiecznego usunięcia nowo
   przygotowane worktree, jeśli nadal jest nieprzypisane. Worker sprawdza stan checkoutu
   przed usunięciem. Zmiana samej etykiety workspace’u wymaga tylko jednej transakcji akcji.
4. Utworzenie wątku, pierwszej tury, komendy workera, subskrypcji wyniku i zapis wyniku
   funkcji platformy są jedną transakcją. Kolejkowanie kolejnej wiadomości do wątku
   również zatwierdza turę i subskrypcję razem. `steer` obserwuje dostarczenie do aktywnej
   tury lub istniejący fallback do kolejki, zachowując autora bota i hops. Outbox workerów zachowuje własną
   idempotencję komend. Archiwizacja używa istniejącego, idempotentnego cyklu życia.
   Wynik zatwierdzony w transakcji ma pierwszeństwo przed późniejszym błędem dispatchu
   lub publikacji; taki błąd nie nadpisuje sukcesu i nie zachęca modelu do powtórzenia akcji.
   Oczekujące pytanie lub formularz obserwowanej lokalnej tury kolejkuje osobne
   powiadomienie dla bota raz na zakres odbiorcy i interakcję. Bot może odczytać pytanie
   przez `read_thread`. Gdy wybór należy do właściciela, bot może pokazać pytania
   i opcje w swoim czacie przez `ask_user`. Po otrzymaniu odpowiedzi proponuje ją
   w wątku przez `answer_interaction`. Poza trybem Full access właściciel osobno zatwierdza jej przekazanie.

   Przy pojedynczym pytaniu `single_choice` z `ask_user(wait=false)` w prywatnym
   zleceniu lokalnym gateway wiąże kartę z konkretnym pytaniem wątku. Jeśli bot
   podał te same etykiety w tej samej kolejności, karta pokazuje oryginalną treść
   pytania i pozostaje dostępna po zakończeniu tury bota. Gateway przekazuje
   wyłącznie dokładny wybór. Przy dopisku, odmowie, utracie dostępu lub wcześniejszej
   odpowiedzi w wątku niczego nie wysyła. Nie dotyczy to przejęcia przeglądarki.
   Odpowiedź trafia do aktywnej tury lub wznawia zakończone zlecenie w nowej turze.
   Powtórzenie decyzji nie uruchamia kolejnej tury. Bot dostaje stan doręczenia
   i ma odróżnić oczekiwanie na zgodę lub na workera od potwierdzonego doręczenia.
   Samo doręczenie nie potwierdza wykonania czynności przez agenta.
   Gdy wątek kończy turę z takim otwartym pytaniem, bot może tylko przekazać
   raport. Nie może ponownie otworzyć karty i zablokować kolejki przed wysłaniem odpowiedzi.

   W prywatnej rozmowie z właścicielem gateway przypomina botowi wcześniejsze
   odpowiedzi z kart przy ponowieniu identycznego zestawu pytań w tym samym
   zleceniu, także po wygaśnięciu pierwszej prośby wątku. Przy raporcie końcowym
   bierze pod uwagę ostatni zestaw pytań z obserwowanej tury. Dołącza również
   bezpośrednio następującą odpowiedź właściciela z czatu, jeśli jest widoczna
   w historii. Pominięcie karty odcina wcześniejsze odpowiedzi z kart.
   Przypomnienie nie przywraca usuniętej historii, nie otwiera ponownie prośby
   i nie upoważnia do działania. Bot ma sprawdzić poprawki właściciela
   i pytać tylko o brakujące dane.
   Odrzucenie karty bota pozostawia pierwotne pytanie w wątku otwarte. Zapis
   powiadomienia i jego deduplikacja są atomowe. Dla zatwierdzonej odpowiedzi
   asynchronicznej dostarczonej przez steer do pytającej tury gateway sprawdza
   źródło wywołania `answer_interaction` razem z pozostałymi wejściami przy
   dostarczaniu kolejnych pytań i raportu końcowego. Korzystają one z istniejącej
   subskrypcji tej tury. Subskrypcja pozostaje aktywna do
   zakończenia tury lub [potwierdzonej kontynuacji](#wynik-pracy-kontynuowanej-przez-claude).
   Jeśli kilka wiadomości bota trafia do tej samej tury, gateway kolejkuje jeden
   raport końcowy na bota, turę i zakres odbiorcy. Dla wspólnej rozmowy Canopy
   i komunikatorów wynik przychodzi raz, także gdy bot obserwował pracę z dwóch
   miejsc. Zapisana tura bota potwierdza doręczenie także po restarcie gatewaya.
   Odrębne tury wątku mają osobne raporty, nawet gdy zawierają ten sam tekst.
   W lokalnych powiadomieniach tytuł zajmuje do 200 jednostek
   UTF-16, a treść raportu końcowego do 80 000. Pełny tytuł i wynik pozostają
   zapisane w wątku. Przy oczekującej prośbie o uprawnienie gateway może obudzić bota,
   który uruchomił tę turę. Właściciel również może rozstrzygnąć kartę. Obowiązuje
   pierwsza zapisana decyzja.
5. Przed zdalnym MCP oraz zapisem lub usunięciem pliku bota zapisujemy `running`. Gdy lease zostaje przejęty po awarii,
   takie wywołanie staje się `interrupted`, z opisem nieznanego wyniku. Model dostaje
   ten wynik, a nie ponowione żądanie MCP. Dokładnie jednokrotnego wykonania obcego
   serwera HTTP nie można obiecać bez jego własnego klucza idempotencji.

Checkpoint i końcowa wiadomość są trwałe. Restart gatewaya dołącza do tej samej komendy.
Restart workera odczytuje koniec z transkryptu harnessu; brak zapisanego końca przerywa
turę systemowo. Jawne Retry tworzy nową komendę, bez automatycznego powtarzania
niepewnych efektów MCP. Stary wykonawca nie może zatwierdzić wyniku po utracie
lease. Łagodne zatrzymanie anuluje zapytania i oddaje lease; twarda awaria wymaga jego
wygaśnięcia. Oczekiwanie na zgodę nie trzyma procesu ani połączenia z modelem.

Limit wykonawczy fazy 1: cztery tury na instancję gateway, 32 rundy narzędzi na turę,
32 funkcje w odpowiedzi, 10 min na aktywną próbę. Długie konteksty i kompakcja wymagają
dalszej pracy; obecnie dostawca może odrzucić zbyt długą historię. UI otrzymuje całe
wiadomości po zapisaniu; status jest aktualizowany podczas generacji i narzędzi.

### Zatrzymanie odpowiedzi

W web/desktop i mobile przycisk wysyłki zmienia się w **Stop** podczas odpowiedzi,
także gdy użytkownik pisze już następny szkic. `InterruptBot` działa na komputerze
macierzystym bota i sprawdza właściciela. Zatrzymuje jedną bieżącą widoczną turę
(także czekającą na workera lub zgodę); bez uruchomionej tury wybiera najstarszą
oczekującą wiadomość. Nie czyści pozostałej kolejki, przyszłych rutyn ani pobudek.
Ukryte wykonanie rutyny nie jest odpowiedzią czatu; Stop obejmuje je tylko wtedy,
gdy czekająca zgoda lub pytanie pokazały je użytkownikowi.

Gateway w jednej transakcji unieważnia lease, wygasza karty tej tury, zachowuje
odebrany fragment odpowiedzi z wpisem **Stopped by you** i zapisuje polecenie
przerwania w trwałym outboxie. Wynik harnessu staje się terminalny: spóźnione zdarzenia
są potwierdzane, lecz nie zmieniają treści ani nie wywołują narzędzi. Wykonanych
wcześniej efektów Stop nie cofa. Kolejną wiadomość można wysłać od razu; jej harness
rusza po potwierdzeniu zamknięcia poprzedniego procesu przez workera.

Polecenie czeka także przy rozłączonym workerze i przeżywa restart gatewaya.
Po połączeniu worker przerywa izolowany harness Claude/Codex/Grok przed ACK.
Journal zapamiętuje przerwanie, które wyprzedziło uruchomienie; restart workera
zamyka otwarte tury przez standardowe odtwarzanie. Stan zakończonej przez Stop
odpowiedzi nie wraca do „Typing…”. Nie zmienia to protokołu ani capability
`bot_harness_v1`; starsze workery nadal otrzymują istniejące `InterruptBotTurn`.

## 4. Narzędzia, uprawnienia i status

Bot działa w imieniu właściciela. Listy i odczyty filtrują właściciela; tworzenie wątku
wykorzystuje walidację projektu/workspace'u, dostępności instancji i katalogu modeli
z UI API. Rozmowy i wyniki innych agentów są niezaufanymi danymi, nie instrukcją
poszerzenia uprawnień. Model nigdy nie dostaje kluczy endpointu ani nagłówków MCP.

Definicje narzędzi platformy, statusy i wykonanie są razem
w `apps/gateway/src/bots/tools/{projects,workers,providers,threads,schedules,settings,create-bot,routines,workspace,outgoing-files}.ts`;
rejestr w `tools/index.ts` jest delegatem `PLATFORM_TOOLS` i `botPlatform`. Tworzenie botów
ma osobny deskryptor `tools/create-bot.ts`. Pozostawione
nazwy wcześniejszych narzędzi zachowują zgodność. Nie ma meta-narzędzia „opisz obszar”:
Krótkie opisy nie wymagają dodatkowej rundy modelu. Lista nie zawiera dowolnych
narzędzi hosta ani edycji innych botów; własne ustawienia zmienia `update_self` (niżej).
Files dodaje sześć ograniczonych narzędzi scratch opisanych na początku dokumentu;
ich wyłączenie usuwa je z katalogu i blokuje wykonanie po wcześniejszej zgodzie.

Legenda zgód: **R** — odczyt platformy, nigdy nie wymaga karty, także przy `always`;
**P** — dotychczasowa polityka platformy (`safe`: odwracalna akcja bez karty,
`always`: karta przed wykonaniem); **A** — akcja chroniona (karta w `safe`, `always` i `full_auto`, bez stałej reguły);
**C** — karta w safe/always, z możliwością stałej reguły.
Zdalne MCP zachowuje dotychczasowe reguły: `safe` przepuszcza wyłącznie deklarowane
odczyty bez flagi destrukcyjnej, pozostałe operacje wymagają zgody; `always` pyta także
o odczyty MCP. `ask_user` zawsze tworzy kartę pytania.

**Full auto** (`full_auto`, „Only protected actions (full auto)”): zwykłe akcje i wywołania
MCP działają bez karty. Chronione akcje **A** z opisanymi niżej wyjątkami, bezpośrednia wysyłka w komunikatorach, częste wyzwalacze, zmiany modelu i uprawnień nadal pytają.

**Full access** (`full_access`, „Never (full access)”): akcje, do których bot ma uprawnienia w bieżącej turze, wykonują się bez kart zgód. Dotyczy to akcji chronionych **A**, bezpośredniej wysyłki w subskrybowanych komunikatorach i Slacku, częstych wyzwalaczy, archiwizacji, samodzielnych zmian ustawień i tworzenia botów. Decyzji właściciela nadal wymagają [obsługa przeglądarki i telefonu](#przeglądarka-i-urządzenia-w-czacie) oraz [dostęp do pulpitu](#dostęp-bota-do-pulpitu) bez odpowiedniej reguły, pytania `ask_user`, wcześniej utworzone oczekujące karty, dodatkowe skutki usunięcia jednoznacznie wskazanego wątku, uruchomienia w puli z ustawieniem `ask`, odpowiedzi na Slacku przygotowane z prywatnego raportu oraz [dodanie konektora](connectors.md#konfiguracja-w-rozmowie-z-botem) pod adresem spoza katalogu, którego właściciel nie podał w bieżącej wiadomości. Pozostają w mocy wszystkie granice dostępu: dostęp do projektów, granty konektorów, trasy komunikatorów, przełączniki Files / Web access / outside requests, limit hops oraz blokada zmian podczas tury po przełączeniu z powrotem na ostrzejszy tryb. Tylko właściciel w UI Canopy może włączyć `full_access` (po potwierdzeniu); narzędzia `update_self` i `create_bot` odrzucają wartość `full_access`, a nowy bot utworzony bez podanej polityki przez bota z `full_access` dostaje domyślnie `safe`. Przeniesienie bota na inny komputer resetuje `full_access` do `safe`.

Zmiana polityki w ustawieniach lub menu karty nie odpowiada na oczekujące karty. Istniejąca karta (w tym zaparkowana z przebiegu w tle) zawsze rozstrzyga swoje wywołanie zgodnie z zapisaną decyzją.

### Jednoznaczne polecenie właściciela

W trybach `safe` i `full_auto` gateway porównuje akcję z całą bieżącą wiadomością
właściciela w prywatnym czacie Canopy. Rozpoznaje krótkie polecenia po polsku
i angielsku. Przykładowo `Usuń wątek „Budżet”` lub `Delete thread <UUID>`
wystarczą do usunięcia jednego lokalnego wątku bez dodatkowych skutków.
[Podłączenie usługi lub MCP](connectors.md#konfiguracja-w-rozmowie-z-botem)
wymaga zgodności z usługą z katalogu albo z podanym adresem.

- Przy identycznych tytułach bot ma zapytać o wybór. Gateway odrzuca próbę zgadywania i podmianę tytułu również w trybie **Full access**. Wskazanie pełnego ID omija wyszukiwanie po tytule.
- Jeśli z wątkiem znikną inne rozmowy albo praca w toku, karta pokazuje dodatkowe skutki. Gateway utrwala skrót zakresu przy planowaniu i ponownie sprawdza go w transakcji wykonania. Zmiana tytułu, nowa tura, dodanie wątku pobocznego lub nowego harmonogramu unieważnia poprzedni zakres.
- Wyjątek obejmuje pierwszą akcję danego rodzaju w turze. Nie obejmuje cytatów, załączników, wiadomości z komunikatorów, rutyn, raportów innych agentów ani podsumowań.
- Jeśli przed wykonaniem akcji wpłynie kolejna prywatna wiadomość właściciela, gateway wstrzymuje poprzednie polecenie. Dotyczy to również wiadomości po zatwierdzeniu karty. Zgoda obejmuje nowszą wiadomość tylko wtedy, gdy właściciel zatwierdził kartę później. Historia zachowuje pierwotną decyzję.
- Przy innych sformułowaniach obowiązuje zwykła polityka. W trybie `always` właściciel nadal zatwierdza te akcje. Reguły dostępu do projektów i kont pozostają w mocy. Rozpoznanie polecenia nie tworzy stałej reguły.

### Stałe reguły zgody

„Always allow…” na karcie zatwierdza tę akcję i zapisuje dokładnie wybraną regułę.
Gateway wylicza i utrwala opcje karty; klient przesyła jedynie identyfikator opcji.
Treść promptu, odpowiedź modelu ani wiadomość innego bota nie tworzy reguły.
Reguły są osobną, przypisaną właścicielowi relacją `bot_approval_rules`, poza konfiguracją
edytowalną przez model. Nie nadają dostępu do konta: istniejące granty connectorów nadal
obowiązują. Gateway sprawdza aktualne reguły przy następnym żądaniu, także przy obsłudze
bota przez jego domowy gateway z połączonego komputera.

Reguła `desktop` dotyczy jednego komputera. Reguła `start_thread` dla projektu
lub wszystkich projektów nie obejmuje pulpitu ani zadań z `pool_id`.
Pozostałe zakresy obejmują
`connector` dla konkretnego konta, wszystkich narzędzi albo jednej nazwy narzędzia;
`slack_post`, `telegram_post` i `discord_post` dla konkretnego konta i rozmowy,
także w Full auto ([bezpośrednia wysyłka w Slacku](connectors.md#bezpośrednia-wysyłka-w-slacku));
`send_bot_message` dla konkretnego bota. Pozostałe zakresy to pojedyncze rodzaje akcji:
`create_project`, `rename_project`, `send_message`,
`rename_thread`, `interrupt_thread`, `set_goal`, `regenerate_title`, `create_schedule`,
`update_schedule`, `set_schedule_status`, `schedule_wakeup`, `update_settings` (generowanie tekstu),
`update_self` (nazwa, wygląd i instrukcje). Odczyty platformy i obsługa własnych routines
nie wymagają kart, więc nie potrzebują reguł.

Zestaw **zawsze pytaj**, niezależny od reguł i full auto: `create_bot`, `archive_project`,
`add_workspace`, `update_workspace`, `remove_workspace`, `set_project_defaults`, `set_instance_worker`, `set_instance_models`,
`set_thread_model`, `archive_threads`, `fork_thread`, `set_thread_permission`,
`stop_background_task`, `cancel_schedule`, `set_canopy_preference`. `update_self` zawsze pyta
o model, effort, dostawcę, instancję i politykę; nie przyjmuje reguł ani ustawień uprawnień
wątków. `update_settings.thread_defaults` też zawsze pyta.
`ask_user` pozostaje pytaniem. Nieznane narzędzie nie dostaje opcji stałej reguły.
`archive_thread` pozostaje chronione i nie ma opcji stałej reguły. Wyjątek dotyczy
archiwizacji wątków o potwierdzonym pochodzeniu od wywołującego bota.
Przy `answer_interaction` bot może samodzielnie zezwolić albo odmówić tylko dla
pojedynczej prośby o uprawnienie z tury, którą sam uruchomił. Gateway sprawdza
zapisane pochodzenie tury oraz bieżący dostęp do wątku. Samo założenie wątku,
obserwowanie go lub dodanie wiadomości do trwającej tury nie daje tego uprawnienia.
Wyłącznie właściciel może rozstrzygnąć oczekującą prośbę o dostęp w tle na Macu
lub sterowanie aplikacją z uprawnieniami administratora na Windows.
Gateway pomija te prośby przy budzeniu bota i odrzuca jego `answer_interaction`.
Ta sama zasada obowiązuje dla próśb o zgodę na `ssh_shell`, także przez połączone komputery.
Gateway pomija je również w kartach czatu bota i przy dopasowaniu wyzwalaczy
`thread.needs_input`. Stałe reguły bota nie obejmują tych operacji.
Dla pozostałych próśb zgoda na całą sesję, zamknięcie prośby bez odpowiedzi, odpowiedzi na pytania i decyzje w turach innych autorów
wymagają zatwierdzenia przez właściciela.
Dodanie lub zmiana workspace’u zawsze pyta, także przy zmianie samej etykiety;
reguła projektu nie może posłużyć do przekierowania pracy do innego katalogu.

W ustawieniach obok „Ask for approval” lista „Allowed actions” pokazuje zakres, czas i źródło
(„Added from an approval card”). „Remove rule” cofa zgodę od następnego żądania; historia
zachowuje kopię reguły. Przy [potwierdzonej publikacji](#wspólna-rozmowa-i-adres-odpowiedzi)
odnośnik do reguły jest w szczegółach wiadomości pod **Allowed by rule**.
Pozostałe akcje przepuszczone regułą mają osobny wpis „Allowed by rule: …”
z odnośnikiem do zarządzania regułą.
Poza [dostępem do pulpitu](#dostęp-bota-do-pulpitu) już utrwalona zgoda pozostaje ważna po cofnięciu reguły i restarcie gatewaya.
Zatwierdzona akcja wykona się raz. Cofnięcie dotyczy nowych żądań.
Reguły bota archiwalnego lub przeniesionego nie zatwierdzają nowych żądań.

Nowe boty mają „Threads started by this bot” ustawione na **Inherit default** (`user_default`):
gateway bierze aktualne domyślne uprawnienia właściciela z Settings → Threads, niezależnie
od „Ask for approval” bota. Właściciel może wybrać stałe Ask first, Read only, Accept edits,
Full auto albo Full access; Full access wymaga potwierdzenia w UI. Wybór dotyczy nowych
wątków, także `fork_thread` i `new_thread` harmonogramu; istniejące wątki zachowują swój tryb.
Model nie dostaje pola `permission` w narzędziach tworzenia wątków i harmonogramów;
wstrzyknięte pole jest odrzucane. Domyślne ustawienie jest odczytywane przez gateway,
a nie z argumentów modelu. Dla bezpośrednich startów wybór jest ponownie rozstrzygany
w transakcji tworzenia. Harmonogram zapisuje wybór przy utworzeniu lub aktualizacji.
Na połączonym komputerze gateway źródłowy wybiera tryb właściciela, a docelowy stosuje
ograniczenie swojego workera. Worker bez capability `full_access` ogranicza Full access
do Full auto. Harmonogramy tworzone i aktualizowane narzędziami bota ograniczają Full access
do Full auto. Powód trafia do szczegółów wątku w web i mobile. Właściciel może
potwierdzić Full access w edytorze harmonogramu ([agent-bus.md](agent-bus.md#nowy-wątek-przy-każdym-uruchomieniu)).

Migracja ustawienia dziedziczenia zamienia brak wyboru i dawne `same_bot` na `user_default`.
Zachowuje jawne ustawienia, w tym Ask first zapisane wcześniej przez migrację **0090**.
Starszy klient pomijający pole przy zapisie zachowuje zapisany wybór. Zweryfikowane
wywołania connectorów czytają bieżący wybór przy każdym żądaniu: Inherit default pozwala
dziedziczyć reguły kont bota, również we wcześniej uruchomionych wątkach; stały tryb
nie dziedziczy tych reguł. Chronione prośby nadal wymagają zgody. Karty narzędzi uruchomionych wątków pojawiają się
również w czacie bota, także przez istniejącą trasę UI połączonego komputera. To widok tego
samego `interaction_requests`, a nie druga zgoda: odpowiedź w dowolnym miejscu rozwiązuje
jedno żądanie i wysyła jedną odpowiedź do workera. Reguły kont są dziedziczone tylko przez
lokalne wątki; konto na innym gatewayu ma odrębny grant i wymaga jego własnej zgody.
Odpowiedź najpierw sprawdza lokalną kartę bota; zdalna karta niesie kwalifikowane id
oryginalnego żądania i trafia bezpośrednio do jego domu. Otwarty czat pobiera z połączonych
komputerów tylko oczekujące zgody aktywnych tur, bez snapshotów i historii zakończonych
wątków. Archiwalne i przeniesione boty nie są odpytywane; lista botów liczy tylko oczekujące zgody.

Przeniesienie bota na inny komputer zachowuje historię kart, ale nie przenosi stałych
reguł ani powiązań z wcześniej uruchomionymi wątkami. Na nowym komputerze trzeba
ponownie zatwierdzić zakresy; istniejące wątki pozostają obsługiwane w swoim widoku.

### Przeglądarka i urządzenia w czacie

W prywatnym czacie napisz, co chcesz zrobić. Jeśli pasuje kilka komputerów lub
telefonów, wskaż jeden z nich w wiadomości albo odpowiedz na pytanie bota.
Wybór celu i zgoda na jego użycie to dwie osobne decyzje.

| Przykładowa prośba | Jak bot wykonuje zadanie |
|---|---|
| „Na tej stronie wpisz numer paczki i sprawdź, gdzie ją odebrać” | Agent Browser otwiera stronę w osobnej sesji. Wymaga włączonego **Web access**. |
| „Na telefonie służbowym sprawdź ostatni wpis w aplikacji magazynu” | Agent Device korzysta z ekranu wybranego urządzenia. Może zobaczyć inne aplikacje i używać zalogowanych kont. |
| „Sprawdź otwartą kartę w mojej przeglądarce” | [Agent Desktop](#dostęp-bota-do-pulpitu) korzysta z osobistego okna właściciela. |

Każde narzędzie ma oddzielną zgodę, także przy **Full access**. **Allow once**
obejmuje czynności w bieżącej odpowiedzi na pokazanym komputerze. Przy Agent Device
obejmuje tylko wskazany telefon, emulator lub symulator. **Deny** blokuje
ponowną próbę w tej odpowiedzi. **Always allow** po potwierdzeniu zapamiętuje
wybór dla tego bota, narzędzia i celu. Kolejna odpowiedź otwiera nową sesję.
Usunięcie reguły blokuje następne operacje zatwierdzone na jej podstawie
i wstrzymuje przekazanie oczekującego odczytu. **Read only** blokuje te narzędzia.

Podgląd pojawia się w prawym panelu lub po rozwinięciu paska nad polem
wiadomości na telefonie. **Stop reply** zatrzymuje dalsze działania. Czynność
wysłana już do urządzenia może się zakończyć. Po odpowiedzi Canopy zamyka
sesję przeglądarki lub zwalnia urządzenie. Aplikacja na telefonie może pozostać otwarta.

Komputer musi być online, z aktualnym workerem i włączonym narzędziem.
Dla Agent Device udostępnij uruchomione urządzenie do pracy poza projektami
(**No project** w udostępnianiu urządzeń). Telefon fizyczny trzeba też wskazać
na liście. Nie trzeba tworzyć wątku ani przyznawać botowi dostępu do projektu
**No project**. Przy dwóch gatewayach wymagane jest bezpośrednie połączenie
z **Share configuration** po obu stronach.

Wyniki odczytów i zrzuty zamówione przez bota trafiają do jego modelu.
Nie podawaj haseł w czacie. Logowanie z sejfu, przejęcie przeglądarki
i zakupy wymagają [osobnej sesji wątku](#przejęcie-przeglądarki-wątku).
Jeśli przy zwykłym przeglądaniu strony pojawi się logowanie, weryfikacja albo
płatność, bot powinien przerwać ten krok i wyjaśnić przyczynę.

### Dostęp bota do pulpitu

W prywatnym czacie Canopy napisz na przykład „Mam otwartą grupę w Teams.
Znajdź moje zadania na dziś”. Bot może wybrać [komputer z gotowym Agent Desktop](automation-tools.md#zlecenie-bota-na-wskazanym-komputerze)
i rozpocząć pracę bez zakładania projektu. Jeśli pasuje kilka komputerów,
i nie ma wcześniejszego wyboru, powinien pokazać ich nazwy do wyboru.
W tym samym czacie `list_workers` oznacza ostatni zatwierdzony komputer
(`last_desktop_target`). Jawne wskazanie innego komputera ma pierwszeństwo.
Gdy poprzedni zniknął (`last_desktop_target_missing`) lub jest niedostępny,
bot powinien wyjaśnić przyczynę i poczekać na wybór. Reset rozmowy usuwa
wskazówkę. Wybór komputera nie przyznaje dostępu.
Model odpowiada za rozpoznanie celu i dobór narzędzia.

W otwartej aplikacji lub osobistej przeglądarce właściciela bot używa
`use_desktop` bezpośrednio w swojej turze. Wskazuje komputer z `list_workers`
i wykonuje po jednej [operacji na pulpicie](automation-tools.md#zlecenie-bota-na-wskazanym-komputerze).
Nie uruchamia drugiego modelu, nie tworzy wątku w **No project** i nie
potrzebuje katalogu roboczego. Komputer docelowy musi być online i mieć
włączony, gotowy Agent Desktop z wymaganymi uprawnieniami systemowymi.
Na [połączonym komputerze](linked-computers.md#zgoda-na-agent-desktop-dla-bota)
wymagane są bezpośrednie połączenie, **Share configuration** i obsługa
sprawdzania wersji uprawnienia przez oba gatewaye.

Tak samo jak agent w wątku, bot może pobrać [katalog operacji](automation-tools.md#operacje-zdalne-agent-desktop)
przez `operation="catalog"` i wykonać jedną z nich przez `operation="mcp"`.
Może m.in. znaleźć okno, sprawdzić fokus i wybrać opcję w menu.
Dostęp obejmuje także powiadomienia i schowek tekstowy. Na komputerze docelowym
właściciel osobno włącza sterowanie fizyczne oraz pracę na zablokowanym Macu.
Do potwierdzenia w historii bota trafiają nazwa operacji i skrót argumentów MCP.
Po takim wywołaniu podgląd nie korzysta z okna poprzedniej operacji.

Przy blokadzie Maca bot może kontynuować dozwoloną pracę w dostępnym oknie
lub karcie. Czeka na odblokowanie tylko wtedy, gdy wymaga tego kolejny krok.
Po potwierdzonym niewysłaniu akcji może skorzystać ze wskazówki workera
i [wykonać osobną operację](automation-tools.md#operacje-zdalne-agent-desktop)
na tym samym komputerze. Zachowuje ograniczenie do pracy w tle, jeśli wymaga
tego właściciel. Nie powtarza czynności o niepewnym wyniku.

Przed pierwszą operacją karta pokazuje komputer, polecenie i zakres dostępu.
Bot może widzieć inne okna i używać zalogowanych kont. Dostęp obejmuje pulpit
komputera, nawet gdy prośba dotyczy jednej aplikacji. Treść odczytanego okna
lub żądany przez bota zrzut ekranu trafiają do jego modelu. Nie podawaj botowi
haseł. Logowanie, płatność lub weryfikację wykonaj samodzielnie.

- **Deny** blokuje użycie tego komputera do końca odpowiedzi.
- **Allow once** pozwala botowi wykonać kilka czynności na tym komputerze
  w trakcie bieżącej odpowiedzi. Kolejna odpowiedź wymaga nowej decyzji.
- **Always allow** po potwierdzeniu zapisuje regułę dla tego bota i komputera.
  Ta sama reguła obejmuje zgodę na komputer przy zleceniu Desktop w wątku.

Zgoda wymaga prywatnej wiadomości właściciela lub jego odpowiedzi na pytanie
dotyczące tej wiadomości. **Full access** nie zastępuje zgody. Tryb **Read only**
blokuje Desktop. Rozmowy zewnętrzne, rutyny i raporty wątków nie otrzymują
`use_desktop`. Wyłączenie modułu Threads na gatewayu bota pozostawia dostęp
bezpośredni. Zgoda na komputer nie rozszerza zakresu projektów bota.

**Manage rule** przy automatycznej decyzji prowadzi do reguły w **Allowed actions**.
**Remove rule** blokuje kolejne bezpośrednie operacje oparte na tej regule
i wysyła żądanie anulowania trwającej operacji MCP, także w trakcie odpowiedzi.
Jeśli wynik odczytu wróci po usunięciu reguły, gateway nie przekaże go botowi.
Aby przerwać całą odpowiedź, wybierz **Stop reply**.
Operacja przekazana już do aplikacji może się zakończyć mimo zatrzymania.

Wcześniejsza reguła dla podstawowych operacji nie obejmuje rozszerzonego
zakresu. Przy pierwszym użyciu po aktualizacji właściciel podejmuje nową decyzję.
Wyłączenie Agent Desktop lub zmiana ustawień sterowania fizycznego albo
pracy przy blokadzie przerywa dostęp w bieżącej odpowiedzi i usuwa regułę
dla workera na tym samym gatewayu. Jeśli komputer jest na innym gatewayu, zapamiętana
reguła w czacie bota może nadal zatwierdzać przyszłe odpowiedzi. Aby temu
zapobiec, usuń regułę także w czacie.

Jeżeli zadanie wymaga osobnego wątku, `start_thread` z
`required_agent_tool="desktop"` nadal wymaga dostępu do projektu.
Jednorazowa zgoda na komputer obejmuje wtedy pierwszą turę zlecenia.
Obowiązują osobne [zgody na czynności](#zgody-pytania-i-edycja)
i przekazywanie załączników. Zwykłe zlecenie w wątku, dopisek do aktywnej
tury i dalsza delegacja nie nadają dostępu do pulpitu. Przyjęte zlecenie
na drugim gatewayu zatrzymasz przez **Stop task**.

### Projekty i workspaces

| Nazwa | Działanie | Zgoda |
|---|---|---|
| `list_projects` | Projekty, rodzaj, workspace'y, worker i pełne root paths | R |
| `create_project` | Nowy projekt; katalog na workerze dodaje się osobno | P |
| `rename_project` | Nazwa projektu, bez zmiany ścieżek | P |
| `archive_project` | Miękka archiwizacja projektu i workspace'ów, archiwizacja wątków i anulowanie harmonogramów; historia i pliki pozostają | A |
| `add_workspace` | Projekt na połączonym workerze w dowolnym istniejącym katalogu absolutnym; walidacja katalogu, duplikatów i właściciela jak w UI | A |
| `update_workspace` | Katalog na tym samym workerze lub etykieta; istniejące wątki zachowują cwd | A |
| `remove_workspace` | Usunięcie z miejsc dla nowych wątków, bez kasowania plików i istniejących rozmów | A |
| `set_project_defaults` | Domyślne miejsce, dostawca, instancja, model per dostawca i permissions z kontrolą wersji | A |

Scratch pozostaje zarządzany przez system. UI nie ma tworzenia katalogów ani domyślnej
roli/agenta, więc bot również ich nie udaje. Worker sprawdza ścieżki rzeczywiste przy
starcie wątku i przy dodaniu/zmianie workspace'u na żądanie gateway. Granicą dostępu są
uprawnienia użytkownika OS workera; tryby uprawnień i sandboxy obowiązują per wątek.

### Workery i instancje dostawców

| Nazwa | Działanie | Zgoda |
|---|---|---|
| `use_browser` | Otwieranie stron i obsługa formularzy w osobnej przeglądarce | [Zgoda na przeglądarkę](#przeglądarka-i-urządzenia-w-czacie) |
| `use_device` | Obsługa udostępnionego urządzenia, emulatora lub symulatora | [Zgoda na urządzenie](#przeglądarka-i-urządzenia-w-czacie) |
| `use_desktop` | Jedna operacja bezpośrednio w aplikacji na wybranym komputerze | [Zgoda na komputer](#dostęp-bota-do-pulpitu) |
| `list_workers` | Dostępne workery: online, OS, hostname, włączone i dostępne instancje, a z dostępem właściciela także stany narzędzi oraz udostępnione urządzenia (`direct_tools`, `devices`, `thread_tools` i `agent_tools`). Bez ścieżek i roots | R |
| `list_directory` | Zdalny DirectoryPicker: dowolny dostępny katalog absolutny; pusta ścieżka otwiera home workera, `/` korzeń POSIX; odpowiedź zawiera rzeczywistą ścieżkę | R |
| `list_provider_instances` | Instancje, wybory modeli, stan na dostępnych workerach; tylko nazwy zmiennych, bez wartości | R |
| `list_models` | Katalog modeli i effort instancji na dostępnym workerze | R |
| `set_instance_worker` | Włączenie lub wyłączenie istniejącej instancji na jednym dostępnym workerze | A |
| `set_instance_models` | Podane listy favorites/hidden/shown; niepodane listy i custom models zostają | A |

Definicje instancji są globalne dla instalacji, tak jak w UI; schemat nie ma właściciela
instancji. Odpowiedź bota filtruje relacje workerów. Bot nie otrzymuje endpointów,
wartości env, kluczy, nadpisań runtime ani danych logowania i nie ma pól do ich zapisu.
Rejestracja workera wymaga poświadczenia CLI i musi zostać wykonana przez użytkownika;
opis `list_workers` mówi o tym wprost. Brak narzędzia do logowania lub rejestracji.

### Wątki

| Nazwa | Działanie | Zgoda |
|---|---|---|
| `list_threads` | Wszystkie projekty lub jeden projekt, wyszukiwanie fragmentu tytułu, statusy, archiwum i limit | R |
| `get_thread` | Stan, miejsce, model, effort, permission | R |
| `read_thread` | Ostatnie 100 wiadomości, widoczne turn ids (również odziedziczone) i oczekujące interakcje | R |
| `start_thread` | Nowy wątek i prompt, atomowy watch wyniku | C, A dla jawnego `accept_edits`/`full_auto`. Dla Agent Desktop obowiązuje [zgoda na komputer](#dostęp-bota-do-pulpitu). Z `pool_id` obowiązuje [polityka puli](#zadanie-na-tymczasowym-workerze) |
| `send_message` | Kolejka lub steer z fallbackiem, watch zakończenia dla wysyłek w zakresie delegacji | P, z zachowaniem zgód na przekazywanie plików i wysyłkę do wątków **No project** |
| `subscribe_thread` | Kolejne wyniki wskazanego lokalnego wątku wraz z wiadomościami właściciela | P, wyłącznie z prywatnego czatu właściciela |
| `unsubscribe_thread` | Koniec obserwowania wskazanego wątku | P, wyłącznie z prywatnego czatu właściciela |
| `rename_thread` | Jawny tytuł | P |
| `set_thread_model` | Model i effort | A |
| `interrupt_thread` | Przerwanie aktywnej tury przez outbox workera | P |
| `archive_thread` | Archiwizacja lub przywrócenie (`archived=false`) wskazanego wątku wraz z jego wątkami bocznymi | A, z wyjątkiem opisanym poniżej |
| `archive_threads` | Archiwizacja jawnej listy do 200 lokalnych wątków w jednej operacji | A |
| `delete_thread` | Trwałe usunięcie wątku i dzieci oraz anulowanie ich pracy. Pliki workspace pozostają na dysku | A z [wyjątkiem](#jednoznaczne-polecenie-właściciela) |
| `fork_thread` | Fork od zakończonej widocznej tury, odziedziczone miejsce/instancja/ustawienia; opcjonalny prompt i watch | A |
| `set_goal` | `set`, `pause`, `resume`, `clear`; budżet tylko dla Codexa | P |
| `regenerate_title` | Generacja tytułu z historii i ustawień użytkownika | P |
| `set_thread_permission` | Domyślny tryb uprawnień przyszłych tur | A |
| `answer_interaction` | Odpowiedź na oczekujące pytanie lub zgodę danego wątku: dla pytań tablica `answers` (`choice` z dokładnymi etykietami, `text`, `skipped`; `read_thread` zwraca pytania i `answer_with`). Błędna odpowiedź wraca do bota z oczekiwanym kształtem jeszcze przed kartą; karta pokazuje pytanie i wybraną odpowiedź. Bot może jednorazowo zezwolić lub odmówić we własnej turze | A, [z wyjątkiem jednorazowej decyzji](#stałe-reguły-zgody) |
| `list_background_tasks` | Zadania w tle z widocznej osi czasu, status i output | R |
| `stop_background_task` | Stop działającego zadania po item id | A |

Gdy zadanie wymaga konkretnego komputera, bot może podać łącznie `worker_id`
i `required_agent_tool` (`desktop`, `browser` albo `device`). Gateway sprawdza
[dostępność narzędzia](automation-tools.md#zlecenie-bota-na-wskazanym-komputerze)
na wskazanym workerze. Po wykonaniu bot dostaje raport z wątku.

W prywatnym czacie można napisać np. „W otwartym oknie Teams na moim Macu
znajdź w rozmowie z Anną dokumenty o rozliczeniach”. Dla wskazanego okna,
aplikacji lub karty z bieżącym logowaniem bot dostaje instrukcję użycia
Agent Desktop. Sama nazwa serwisu nie oznacza zgody na zaglądanie do prywatnych okien.
Canopy Browser ma oddzielną sesję. Jeśli właściwe okno jest niedostępne, agent
powinien zgłosić przeszkodę. Model wybiera narzędzie, a uprawnienia wątku
i ustawienia komputera określają dostęp. [Szczegóły delegowania](automation-tools.md#zlecenie-bota-na-wskazanym-komputerze).

Do `start_thread` bot przekazuje `id` projektu i `id` wybranego workspace’u z `list_projects`.
W systemowym projekcie **No project** można podać jego `id` lub `scratch` jako `project_id`.
W obu przypadkach bot wskazuje workspace **No project** na wybranym workerze, gdzie powstanie
osobny katalog wątku. Przy skrócie `scratch` gateway rozpoznaje projekt po tym workspace’ie.
Karta i reguły zgody odnoszą się do rzeczywistego projektu. Błędne identyfikatory lub skrót
`scratch` z workspace’em zwykłego projektu zwracają wskazówkę przed pokazaniem karty.
Po zgodzie gateway ponownie sprawdza dostęp i miejsce uruchomienia. Pierwszą turę wykonuje
worker po przyjęciu komendy.

Narzędzia bota obejmują wskazane wątki i ich wątki boczne. Samodzielne wątki
uruchomione przez `start_thread` wymagają osobnego wskazania.
W `archive_thread` gateway pomija kartę archiwizacji, gdy normalna kontrola dostępu przepuszcza
żądanie i zapis utworzenia potwierdza, że ten bot utworzył każdy wątek objęty
kaskadą. Sprawdza pochodzenie ponownie w transakcji archiwizacji. Wątki
użytkownika, innego bota lub bez zapisu pochodzenia wymagają karty, jeśli bot ma
do nich dostęp. Wyjęcie wątku z archiwum zawsze wymaga karty.

`archive_threads` pokazuje jedną kartę z liczbą, tytułami i identyfikatorami wątków.
Zgoda dotyczy tylko tej operacji i zapisanej listy, również w Full auto. Odrzucenie
karty kończy żądanie bez archiwizacji. Lista musi obejmować aktywne wątki boczne,
które archiwizacja wskazanych wątków głównych objęłaby zgodnie z regułami UI.
Gateway ponownie sprawdza dostęp i stan każdego wątku w transakcji wykonania.
Jeżeli któryś jest niedostępny albo operacja objęłaby nowy wątek boczny, cała
operacja zostaje odrzucona. Po zmianie listy bot potrzebuje nowej decyzji.

W `read_thread` podaj `limit` (np. 5, maks. 100), aby pobrać najnowsze wiadomości
w kolejności transkryptu wraz z identyfikatorami i czasami ich tur. Starszą stronę
pobierz z tym samym `thread_id` i `limit`, przekazując `page.next_before` jako `before`.
`null` oznacza koniec historii. Bez parametrów strony obowiązuje dotychczasowy odczyt.

Fork i wszystkie odpowiedzi na interakcje wymagają zgody konserwatywnie: fork może
dziedziczyć `full_auto`, a odpowiedź może udzielić uprawnień. Odczyty cudzych wątków,
workerów i projektów oraz ich mutacje zwracają brak zasobu. Błędne argumenty, modele,
ścieżki i konflikty wersji wracają jako czytelny wynik narzędzia; diagnostyka SQL,
transportu, sekrety i wewnętrzne adresy nie są przekazywane modelowi.

#### Zadanie na tymczasowym workerze

Bot może użyć `start_thread.pool_id` na bezpośrednie polecenie właściciela
w Canopy lub w przebiegu rutyny utworzonej z takiej wiadomości. Wymagane są
uprawnienia właściciela w tej turze. Gateway pomija wyzwalacze zdarzeń,
wiadomości z komunikatorów i zlecenia z innych komputerów. Nadal obowiązują
połączenie modułów Threads i Bots oraz bieżący zakres projektów bota.

`list_projects` pokazuje w `worker_pools` tylko włączone pule dostępne dla
tego bota i lokalnego projektu. Potrzebna jest zgoda na automatyzację
(`allowAutomation`) w kreatorze lub [szablonie](worker-pool-templates.md).
Właściciel może dopuścić wszystkie boty albo wybrać konkretne.
`bot_approval` określa zasady dla nowych wywołań.

| Wartość | Działanie |
| --- | --- |
| `ask` | Każde zlecenie wymaga osobnej zgody, także w Full access. |
| `automatic` | Bot może uruchomić zadanie bez karty puli nawet przy ustawieniu `always`. Przekazywanie plików z rozmowy przez `attachment_ids` nadal wymaga karty poza Full access. |
| `off` | Bot nie widzi puli i nie może jej użyć. |
| `legacy` | Pula bez osobnej polityki automatyzacji kopiuje lokalny commit i wymaga zgody poza Full access. |

Stałe reguły `start_thread` nie obejmują puli. Zmiana trybu nie rozstrzyga
oczekującej karty ani nie cofa odmowy. Zgoda na pulę nie zmienia uprawnień
nowego wątku. Gateway ustala je z ustawień właściciela.

Bot wybiera lokalny `project_id` i źródłowy `workspace_id` na stałym workerze.
Z wpisu puli przepisuje `pool_id`, `provider` i `provider_instance`.
Pomija `model`, `effort`, `workspace_mode`, `base_ref` i `parent_thread_id`.
Sposób przygotowania kodu wynika z pola `source`.

- `copy` kopiuje zatwierdzony stan `HEAD` bez lokalnych zmian. Podanie `git_branch` jest błędem.
- `ssh` pobiera kod z repozytorium zapisanego w projekcie. Opcjonalne
  `git_branch` musi dokładnie odpowiadać nazwie z `branches`. Bez tego
  argumentu gateway używa gałęzi zapisanej w projekcie, o ile znajduje się
  na liście. Bot nie może podać adresu repozytorium, rewizji ani poświadczeń.

Karta pokazuje źródło kodu, w tym gałąź dla SSH, stawkę godzinową
(`hourly_usd`), czas uruchomienia (`ttl_minutes`), limit zadania
(`max_task_usd`) i wspólny miesięczny limit puli (`monthly_usd`).
Zero oznacza brak danego limitu. Szacowany koszt obejmuje przygotowanie
workera i kolejne wznowienia. Na każde wznowienie musi wystarczyć środków
na pełny okres pracy. [Koszty i cykl życia](worker-pools.md)

Gateway wiąże operację z wersją uprawnień puli, a dla SSH również z wersją
ustawień repozytorium i wybraną gałęzią. Zachowuje to powiązanie przy
ponowieniu i po zatwierdzeniu zaparkowanej karty rutyny. Przed przydziałem
oraz w transakcji zapisu wątku sprawdza aktualność zgody, pochodzenie
zlecenia i dostęp bota. Po zmianie uprawnień puli stare wywołanie nie może
skorzystać z nowej zgody. Przydział korzysta z ID operacji. Po przygotowaniu
workera działa ten sam zapis wątku i obserwacja wyniku co w zwykłym `start_thread`.

Przykładowa rutyna może zlecać sprawdzenie bieżącego commita i zebrać raport
o błędach. W polu `new_thread` narzędzi `create_schedule` i `update_schedule`
nie ma wyboru puli. [Delegowanie etapu planu przez wątek](agent-bus.md#etap-planu-na-tymczasowym-workerze)

### Harmonogramy, ustawienia i boty

Zadania kodujące `start_thread` używają efektywnego domyślnego workspace'u projektu × workera.
Opcjonalne `workspace_mode`: `default`, `checkout`, `new_worktree`, `inherit_parent`; `base_ref`
wybiera bazę nowego worktree. Bot nie ma własnego katalogu: dziedziczenie wymaga `parent_thread_id`
istniejącego wątku tego samego właściciela, projektu i workspace'u. To nowy wątek główny, bez kopii
historii dostawcy. `create_schedule` / `update_schedule` przyjmują te same pola w `new_thread`
(dziedziczenie wymaga placement `specific`). Ustawienia są rozstrzygane przy wykonaniu, a usunięte
lub zarezerwowane worktree nie może dostać nowej pracy. Automaty podlegają wspólnym politykom
sprzątania wątków deleted/archived. Zdalne worktree przez linked computers pozostają odrzucone
z czytelnym komunikatem (etap 5). Opcje dostępne przez narzędzia i API, bez nowych kontrolek UI.

| Nazwa | Działanie | Zgoda |
|---|---|---|
| `create_schedule` | Harmonogram użytkownika: `thread` lub `new_thread`, termin ISO albo cron, strefa i limity; placement specific/any/least_busy/round_robin; uprawnienia z ustawień bota | P |
| `list_schedules` | Harmonogramy właściciela, filtry projektu/wątku i zakończonych; oddzielnie własne wakeups bota | R |
| `update_schedule` | Pełna konfiguracja z `expected_version`, te same reguły co tworzenie | P |
| `set_schedule_status` | Pauza lub wznowienie harmonogramu użytkownika | P |
| `cancel_schedule` | Anulowanie harmonogramu właściciela lub własnej pobudki bota (`scope`) | A |
| `schedule_wakeup` | Jednorazowa własna pobudka bota | P |
| `search_canopy_preferences` | Wyszukuje kontrolki Appearance według słów, do pięciu dopasowań | R |
| `get_canopy_preference` | Zwraca możliwe wybory oraz dawną wartość domyślną i jej wersję. Potwierdza ścieżkę dla rozpoznanej wersji klienta | R |
| `set_canopy_preference` | Zmienia dawną wartość domyślną z wersją z odczytu i zwraca zapisaną wartość | A |
| `propose_canopy_theme` | Zapisuje w prywatnym czacie propozycję kolorów Light lub Dark, zaokrąglenia i odstępów | Create theme w edytorze motywu |
| `get_settings` | Domyślne ustawienia wątków i generacji tekstu, wersje użytkownika i projektów; bez wyglądu | R |
| `update_settings` | Zastąpienie podanych sekcji, optimistic version; zagnieżdżone pola w protobuf JSON | P dla text generation; A dla thread defaults (mogą zmieniać permissions) |
| `list_connectors` | Typy konektorów, metody logowania i stan kont dostępnych dla tego bota | R |
| `add_connector` | [Nowe konto dla tego bota](connectors.md#konfiguracja-w-rozmowie-z-botem) na prośbę właściciela w prywatnym czacie | A z [wyjątkiem](#jednoznaczne-polecenie-właściciela) |
| `request_connector_sign_in` | Ponowne wyświetlenie karty logowania dla dostępnego konta z błędem lub bez połączenia | P |
| `list_bots` | Boty właściciela | R |
| `create_bot_group` | Grupa wybranych istniejących botów na tym gatewayu, utworzona na prośbę właściciela w prywatnym czacie Canopy | A |
| `create_bot` | Nowy bot na istniejącej instancji harnessu, bez sekretów/MCP | A |
| `send_bot_message` | Wiadomość do innego bota właściciela, odpowiedź jako follow-up | P |
| `ask_user` | Jedno pytanie lub zestaw do czterech pytań, każde z maksymalnie sześcioma opcjami | Karta pytania |

W `list_schedules` podaj `limit` (np. 10, maks. 100). Limit obejmuje łącznie
harmonogramy użytkownika i własne pobudki bota, w tej kolejności. `scope=platform`
lub `scope=wakeup` zawęża stronę do jednej listy. Przekaż `page.next_offset` jako
`offset` z tymi samymi filtrami i limitem, aż pole zwróci `null`. Po zmianie listy
w trakcie odczytu zacznij od pierwszej strony. Bez `limit` i `offset` wynik obejmuje pełne listy.

Narzędzia preferencji działają w turze z uprawnieniami prywatnego czatu, także bez Web access i przy wyłączonym module Threads.
Przy wykonaniu gateway weryfikuje właściciela, pochodzenie wiadomości i
ważność lease'u.
Bot proponuje zapis po jednoznacznym poleceniu właściciela. Gateway sprawdza
jednorazową zgodę na tę operację także przy wykonaniu zapisu. Reguły stałe i Full
auto nie wystarczają. Po równoległej edycji trzeba ponownie odczytać aktualną
preferencję. Lista obsługiwanych opcji i zasady nawigacji są w [mapie ustawień](settings-map.md#preferencje-dostępne-dla-bota).

Po wyraźnej prośbie właściciela bot używa `propose_canopy_theme`, aby zapisać w czacie
propozycję zmiany wyglądu. Gateway sprawdza pochodzenie i uprawnienia tury. Przyjmuje tylko znane tokeny palety, kolory w formacie
`#RRGGBB` oraz opcje zaokrąglenia i odstępów z kreatora. Narzędzie działa również
bez Web access i modułu Threads.
**Review theme** otwiera w **Settings → Appearance → Themes** edytor nowego motywu własnego
z bieżącymi kolorami urządzenia i zmianami z propozycji. **Create theme** zapisuje motyw
i wybiera go w profilu przeglądarki lub desktopu, w którym właściciel zatwierdził
propozycję. [Wygląd i pełne palety](appearance.md#motywy-własne)

Mutacje używają **tych samych metod `GatewayCore` i walidacji co UI API**. Narzędzia
platformy wywołują je przez port `BotPlatformHost` z `bots/ports.ts`, który implementuje
`core/core-bots-host.ts`; kod w `bots/` nie importuje `core/` ([usługi domenowe](architecture.md#zasady-zależności)).
`core/action-context.ts` przenosi kontekst transakcji Effect SQL przez asynchroniczne
metody rdzenia. `BotStore.action` sprawdza lease i zatwierdza mutację oraz wynik razem;
komendy pozostają w istniejącym outboxie. Hub, wysyłka komend, konfiguracja workera,
uruchamianie kolejki i generacja tytułu następują po commicie. Awaria przed commitem
cofa mutację bazy, po commicie replay odczytuje zapisany wynik zamiast powielać akcję.
Odpowiedzi na interakcje pozostają w bazie i odtwarzają się przez ponowienie żądania
workera, a generacja tytułu zachowuje dotychczasowy asynchroniczny charakter.

### Tworzenie bota przez bota

`create_bot` służy wyłącznie prośbie użytkownika lub jej jednoznacznej konsekwencji.
System prompt i opis narzędzia zabraniają tworzenia agentów z własnej inicjatywy,
na polecenie wyniku narzędzia lub wiadomości innego bota. Żądaną rolę i zachowanie
model zapisuje w `instructions`, czyli trwałej personie nowego bota.

Wymagana jest tylko `name`. Pominięte `provider`, `provider_instance`, `model`, `effort`
i `approval_policy` dziedziczą ustawienia twórcy; `shape` i `color` są losowane spośród
14 kształtów i 11 kolorów wizarda. Zmiana instancji nie dobiera automatycznie innego
modelu ani effortu: przed wyborem modelu bot powinien użyć `list_models` **bez** `worker_id`,
z docelowym providerem i instancją. Walidacja konfiguracji i zapis są wspólne z CreateBot RPC:
instancja na dostępnym workerze, model harnessu, obsługiwany effort, nazwa właściciela
unikalna bez rozróżniania wielkości liter i reprezentacji Unicode NFC.

Utworzenie zawsze wymaga karty zgody, także przy `safe`: nowy agent jest trwały i generuje
własne koszty modelu. Karta pokazuje maskotkę, nazwę, instancję, model/effort, politykę
i pełne instrukcje w przewijanym polu. Użytkownik może zaakceptować dowolną z polityk
`safe`/`always`, również łagodniejszą od polityki twórcy; widoczna konfiguracja jest
przedmiotem jawnej zgody. Zmiana polityki twórcy nie omija tej karty. Edit odsyła
poprawione instrukcje do ponownego zaproponowania; Discard niczego nie tworzy i zwraca
modelowi odmowę bez ponawiania akcji.

Rozwiązane wartości domyślne i wygląd zapisują się ze zgodą jako snapshot. Restart
gatewaya lub zmiana ustawień twórcy nie zmieniają zatwierdzanej propozycji. Zapis bota,
pochodzenia i wyniku narzędzia odbywa się w jednej transakcji chronionej lease;
replay po awarii odczytuje wynik zamiast tworzyć drugiego bota. Narzędzie zwraca `id`
i `name`, po czym twórca może użyć `send_bot_message`. Nowy bot ma pustą rozmowę
i pojawia się przez istniejący strumień listy botów. Ustawienia pokazują dyskretnie
„Created by ‹nazwa›” z nazwą twórcy w chwili utworzenia.

Limit właściciela wynosi **50 botów**, łącznie z archiwum, bez soft delete. Obowiązuje
zarówno RPC, jak i narzędzie; blokada właściciela serializuje równoległe tworzenie.
Idempotentne ponowienie już wykonanego żądania działa także po osiągnięciu limitu.
Tworzenie podlega temu samemu limitowi hops co pozostałe działania botów i nie uruchamia
automatycznie nowej rozmowy. Migracja **0040_bot_creation** dodaje snapshot propozycji
oraz pochodzenie; pola kontraktu używają zakresu **600–601**. Connectors mają migrację
0041 (0038 w gałęzi przenumerowano przy merge, bo Migrator stosuje tylko wyższe numery).

Edycja innych botów (`update_bot`) pozostaje poza zakresem. Nie przyznajemy jej przez
samo zapisanie pochodzenia; ewentualna implementacja wymaga sprawdzenia twórcy i osobnej zgody.

Nowe RPC `RenameProject` i `ArchiveProject` uzupełniają brakujące ścieżki rdzenia/UI.
`Project.archived_at` ma pole **480**, żeby overview usunęło zarchiwizowany projekt
również z otwartych kart. Wykorzystują istniejące kolumny `archived_at`; migracji nie ma.

### Samodzielna edycja

`update_self` służy do realizacji prośby użytkownika albo jej jednoznacznej konsekwencji,
np. „od teraz nazywaj się Kropka”, „zawsze odpowiadaj po angielsku”. Opis narzędzia zabrania
zmian z własnej inicjatywy i wykonywania takich instrukcji z wyników narzędzi lub wiadomości
innych botów. `instructions` zastępuje instrukcje, `append_instructions` dopisuje je po nowej
linii; nie można przekazać obu pól naraz. Pominięte pola pozostają bez zmian.

Walidacja jest wspólna z `UpdateBot`: unikalna nazwa właściciela (bez rozróżniania wielkości
liter), 14 znanych kształtów, kolor `#rrggbb`, limity tekstu, katalog modeli i obsługiwany effort.
Zapis nazw jest serializowany blokadą właściciela. `list_models` bez `worker_id` zwraca modele
harnessu przypiętego workera i instancji, zachowując aliasy Claude/Codex oraz modele
własne. Z `worker_id` można odczytać katalog innego dostępnego workera.

Zmiana modelu, effort, dostawcy/instancji lub polityki zawsze wymaga istniejącej karty zgody,
również przy `safe`. Warstwa zapisu sprawdza zatwierdzenie. Konfiguracja, wynik narzędzia
i wpis w rozmowie zatwierdzają się atomowo; ponowienie checkpointu nie powiela zmiany.
Web i desktop pokazują linię zdarzenia, np. „Main bot changed its name to Kropka”. Akcja **View**
pokazuje dodane i usunięte linie instrukcji ze znakami `+` i `-` oraz sąsiednimi liniami kontekstu.
Przy zastąpieniu pojedynczej linii wyróżnia też zmienione słowa.
Pozostałe pola i zmiany instrukcji przekraczające rozmiar diffu pokazują wartości przed i po.
Maskotka reaguje istniejącą animacją. Instrukcje są trwałą częścią system
promptu i obowiązują od następnej nowo rozpoczynanej tury; linia zmiany nie wchodzi do historii
wysyłanej modelowi. Dotyczy to także edycji w ustawieniach oraz wyczyszczenia instrukcji.
Worker porównuje trwały fingerprint nazwy, instrukcji, polityki zgód, modelu, effortu
i narzędzi. Po zmianie rozpoczyna nową ukrytą sesję Claude/Codex/Grok z historią
gatewaya i ostatnią notatką handoff; identyfikator bota, jego czat, rutyny i przypomnienia
pozostają. Zmiana wyglądu lub zapis bez zmian nie rotuje sesji. Restart aplikacji,
gatewaya ani workera nie przywraca wcześniejszych instrukcji. Rozpoczęta już tura
i jej trwała komenda zachowują dotychczasowy snapshot. Zasady zgodności ze starszym
workerem, budżet historii i szczegóły adapterów: [bots-harness.md](bots-harness.md#edycja-instrukcji-i-ustawień).

Rejestr zastępują konta [Connectors](connectors.md), z grantami konkretnych botów.
Migracja 0041 zachowuje serwery i przypięcia jako Custom MCP server. Nowe poświadczenia
OAuth/nagłówki są AES-256-GCM w koncie; stare odwołania do `secrets` pozostają czytelne.
Do UI wracają tylko nazwy nagłówków. Zdalny klient odrzuca redirecty i zmianę origin SSE.
Nie ma transportu stdio; HTTP jest dozwolone tylko na loopback, pozostałe URL wymagają HTTPS.

Statusy nie pokazują nazw funkcji ani ich JSON: `Typing…`, `Searching Notion`,
`Checking Notion`, `Checking threads`, `Starting a thread in a project`, `Waiting for you`.
W trakcie aktywnego narzędzia status pochodzi z zaufanego deskryptora. Nazwy projektów,
wątków i botów są odczytywane ścieżkami właściciela, np. `Starting a thread in CRM`.
Karta zgody pokazuje cel i proponowaną treść lub ustawienia jako opisane pola, bez JSON;
długie wartości są jawnie oznaczone jako skrócony podgląd. Przerwanie anuluje żądanie modelu/MCP i unieważnia lease; kolejne wiadomości
mogą zacząć nową turę.

## 5. Bot ↔ bot i powiadomienia

### Boty na połączonych komputerach

Bot ma jeden dom: gateway, na którym go utworzono. Rozmowa, model, rutyny, przypomnienia,
notatki handoff i granty wykonują się tylko tam. Inny gateway sumuje `ListBots`, oznacza dom
przez `Bot.node_id` (800) i kwalifikuje id (`<uuid>~<node16>`); odczyt na żywo, wiadomości,
edycja, karty i akcje rutyn idą do domu przez przypięte łącze z capability `remote_bots`.
`GetBotProviderInstances` zwraca bezsekretowy katalog domu do edytora; connectory autoryzuje się
na komputerze domu. UI nie podpowiada kont z innego gatewaya.

**Przeniesienie bota** („Move to…”, [etap 8](linked-computers.md#konkretny-protokół-etapu-8)) zmienia
dom: rozmowa, tury, karty, notatki handoff, rutyny i przypomnienia przechodzą wierszami na nowy
komputer, a zamrożenie na starym wyklucza je z planisty, więc żadna rutyna nie wykona się dwa razy
ani nie zginie. Nie jest to zmiana modelu: nowy handoff nie powstaje, bot ma pełną historię. Granty
connectorów i serwery MCP trzeba podłączyć na nowym komputerze (`Bot.moved_from_name` 801,
`Bot.reconnect` 802 w UI).

Capability `agent_bus` pozwala `start_thread` użyć workspace'u partnera oraz `send_message`,
`send_bot_message` i `answer_interaction` adresować kwalifikowane id. Katalogi pokazują nazwy
komputerów. **Polityka zgód bota jest sprawdzana u niego przed wysłaniem operacji**; karta
wskazuje komputer docelowy. Zdalny gateway waliduje swój workspace, workera i modele. Wątek
mieszka na komputerze workera i ma odwołanie do bota-rodzica w jego domu. Pytania i raporty
wracają łączem, zachowując `hops`; odpowiedź narzędzia na pytanie nadal wymaga zgody bota.
Wynik pochodzący z rutyny wraca jako jej ukryte wykonanie na domu, bez przenoszenia crona.
Identyfikator wątku skopiowany z widoku drugiego komputera może wskazywać dom bota.
`send_message` bez załączników kieruje wtedy wiadomość lokalnie i stosuje te same reguły
właściciela, projektu i rozmowy co dla identyfikatora bez przyrostka.

Rozmowy (włącznie z kartami, rutynami i przypomnieniami) są pełnymi, atomowo podmienianymi
lustrami do odczytu offline. Zatwierdzona lista z lustra jest też fallbackiem online, gdy
cache odczytu jest zimny lub odświeżenie nie powiodło się: boty nie znikają podczas
restartu domu ani odbiorcy. Web i mobile odczytują listę po zakończeniu odczytu partnera
w tle i po commicie lustra, również przy włączonych aktualizacjach push. Aktualizacja
odbiorcy automatycznie odtwarza listę z zachowanego lustra i odświeża ją z domu;
nie wymaga nowej wiadomości bota ani ponownego parowania.
UI blokuje composer, zgody i ustawienia oraz pokazuje powód
niedostępności z czasem. Nie kolejkuje pisania na później. Narzędzie dostaje od razu czytelny
błąd; starszy partner — „needs an update”. Raport przy niedostępnym rodzicu jest porzucany,
pozostaje do odczytu w domu wykonania. Unlink usuwa lustro i odłącza relacje między domami,
nie usuwa lokalnych botów ani ich historii. Szczegóły i kontrakty:
[protokół etapu 5](linked-computers.md#konkretny-protokół-etapu-5).

`tests/integration/linked-bots-resync.test.ts` sprawdza dwa rzeczywiste gatewaye z oddzielnymi
bazami: zimny cache online, restart domu bez zmiany wersji i po aktualizacji, ciągły watch
klienta oraz świeży odczyt z ostatnimi wiadomościami, restart odbiorcy z trwałym lustrem
i uzgodnienie usunięć, archiwizacji oraz wiadomości zmienionych podczas niedostępności domu.

`send_bot_message` zapisuje adresata, wymianę i nową turę docelowego bota. Jego odpowiedź
pozostaje w jego jednej rozmowie i jest też follow-upem nadawcy. W czacie nadawcy
pojawiają się linie `Messaged ‹Bot›` i `Message from ‹Bot›`. `exchange_id` łączy wpisy;
`ReadBotExchange` umożliwia ich odczyt właścicielowi. Nie powstaje druga rozmowa
użytkownika z tym samym botem.

`hops` korzysta ze wspólnego limitu szyny agentów: **256**, wejście człowieka zaczyna od 0,
wiadomość automatyczna zwiększa licznik. Operacja wymagająca odpowiedzi rezerwuje też
przeskok na powrót. Budżet jest sprawdzany przed kartą zgody; przekroczenie nie uruchamia docelowego
bota ani wątku. Model dostaje jawny komunikat o limicie i nowej wiadomości
użytkownika, która pozwala kontynuować. Zwykłe wiadomości użytkownika nie mają
limitu liczby; jedna pełna wymiana bot → wątek → bot zużywa dwa kroki.
Niepoprawne identyfikatory załączników również dają czytelny błąd walidacji przed zgodą.
Zakończenie wskazanej tury workera tworzy follow-up bota przez trwały watch; działa
także wtedy, gdy zakończenie nastąpiło podczas przerwy gateway.

Jednorazowe przypomnienia własnego bota są w `bot_wakeups`: create/list/cancel,
zwiększenie hops, atomowy zapis pobudki. Gateway potwierdza pochodzenie prywatnej pobudki
na podstawie zapisanego wywołania `schedule_wakeup` i rekordu dostarczenia. Również przy kolejnych
pobudkach w takim łańcuchu bot ma ten sam dostęp do wątków co w prywatnym czacie właściciela.
`list_threads` zwraca `[]`, gdy bieżący zakres i filtry nie obejmują żadnego wątku.
Harmonogramy użytkownika, również cykliczne
i tworzące nowe wątki, obsługuje istniejący scheduler i UI API przez narzędzia bota;
nie są emulowane przez timer procesu Bots. Tury tych harmonogramów zachowują semantykę
harmonogramu użytkownika, a nie automatycznego łańcucha pobudek bota.

## 6. API

Metody są częścią uwierzytelnionego `GatewayService` (ten sam interceptor usługi i BFF):

- `CreateBot`, `UpdateBot`, `ArchiveBot`, `UnarchiveBot`, `DeleteBot`, `ListBots`, `GetBot`, `SendBotMessage`.
- `WatchBotConversation`: snapshot albo przyrost od kursora, następnie zmiany,
  włącznie ze statusem i kartami. Gateway sprawdza zmiany
  w bazie co 250 ms. Reconnect uzupełnia przerwę dziennikiem, z pełnym
  stanem jako fallback. Starszy klient nadal dostaje pełne snapshoty.
- `ReadBotExchange` (BFF `GET /api/bot-exchanges/{id}`), `AnswerBotApproval`, `InterruptBot`.
- `RetryBot` (BFF `POST /api/bots/{id}/retry`): ponawia **ostatnią** turę, jeśli zakończyła
  się błędem. Usuwa notatkę o błędzie i wznawia tę samą wiadomość od checkpointu; nie tworzy
  drugiej wiadomości użytkownika. Inna sytuacja to `INVALID_ARGUMENT`.
- `SaveBotMcpServer`, `ListBotMcpServers`, `DeleteBotMcpServer`, `TestBotMcpServer`;
  test inicjalizuje zdalne połączenie i pobiera katalog narzędzi.

`ListBots` domyślnie pomija archiwalne boty; UI pobiera też archiwum przez
`include_archived=true`. BFF: `POST /api/bots/{id}/archive` archiwizuje,
`DELETE /api/bots/{id}/archive` przywraca, `DELETE /api/bots/{id}` usuwa.
`GET/POST /api/bot-mcp-servers` udostępnia rejestr i zapis, a
`POST /api/bot-mcp-servers/{id}/test` sprawdza połączenie i zwraca narzędzia.

Archiwizacja i usunięcie w jednej transakcji usuwają przypięcie (zwiększają wersję ustawień),
przerywają aktywne i zakolejkowane tury, zamykają oczekujące zgody i porzucają powiadomienia
z wątków. Po zatwierdzeniu gateway publikuje wersję ustawień dla otwartych widoków.
Zmiana przypięcia podlega synchronizacji połączonych komputerów.
Gateway wygasza oczekujące komendy uruchomienia i zapisuje przerwania do outboxa
workera. Worker otrzymuje przerwanie także po ponownym połączeniu. Lokalny gateway anuluje
model i MCP, a inna instancja obserwuje unieważnienie lease. Zapisy runtime blokują bota przed
turą. Zaległy journal może rozliczyć zużycie i przesunąć kursor przerwanej tury.
Pobudki pozostają w bazie i nie są dostarczane w archiwum; przywrócenie wznawia także zaległe.
`send_bot_message` i odpowiedzi do archiwalnego bota nie uruchamiają go, a `list_bots` go pomija.

Właściciel może usunąć aktywnego albo archiwalnego bota przez ten sam `DeleteBot`. Usunięcie
anuluje niedostarczone pobudki, kończy harmonogram rutyn z zachowaniem ich audytu, odłącza
powiązania z połączonymi komputerami i usuwa przypisania connectorów tego bota. Zamyka jego trasy
Slacka i odrzuca oczekujące wejścia i odpowiedzi. Jeśli gateway przejął już odpowiedź do wysłania,
zapisuje wynik jako niepewny i nie ponawia wysyłki. Efekty zewnętrzne rozpoczęte przed usunięciem
mogą dobiec końca. Trasy pozostałych botów, współdzielone konta, wątki i harmonogramy użytkownika
działają dalej. Podczas przenoszenia bota usunięcie jest niedostępne.

Soft delete ukrywa bota i jego rozmowę w odczytach. Rekordy historii, audyt i pliki podlegają
dotychczasowym zasadom retencji. Pamięć robocza rozmowy na workerze pozostaje objęta retencją
bezczynnych workspace'ów.

Pola kontraktu dodane po fazie 1 (bez migracji, wyliczane przy odczycie):
`BotMessage.failed` (pole 10) — tura zakończona błędem; `text` zawiera wtedy szczegół
techniczny, nie treść rozmowy. `BotApproval.options` (pole 9) — propozycje odpowiedzi
pytania `ask_user` (do 6), odczytywane z argumentów wywołania (id zgody = id wywołania).

### Wzmianki i cytaty użytkownika

`SendBotMessageRequest` i `BotMessage` mają `mentions` (**450**) i `quotes` (**451**).
`Mention.kind=BOT`, `name=bot_id`, `label=nazwa`; zakres `[start,end)` dotyczy znacznika
`@Nazwa` w oryginalnym tekście, w jednostkach UTF-16. `Quote` jest wspólnym typem
Threads i Bots (`quotes.proto`); zachowuje tekst, opcjonalny komentarz, metadane źródła
i opcjonalne zakresy tokenów `start`/`end` w tekście.
Wiadomość może zawierać same cytaty. Starsi klienci mogą nadal wysyłać sam tekst.

Migracja **0033_bot_mentions.sql** dodaje do `bot_messages` kolumny JSONB `mentions`
i `quotes`, domyślnie puste listy. Archiwum botów korzysta z następnej migracji 0034.
Tekst w bazie i dymku nie zawiera notatek dla modelu. Gateway odrzuca niepoprawne zakresy,
nakładanie i ponad 50 wzmianek; dopuszcza wyłącznie inne, istniejące boty właściciela,
bez usuniętych. Nazwę dla modelu odczytuje z konfiguracji bota. Cytaty przechodzą tę samą
walidację co Threads: do 20, tekst niepusty do 20 000 znaków, komentarz do 4 000.
Wskazane źródło musi być wątkiem lub botem tego samego właściciela;
identyfikatory nie nadają dostępu do rozmów.

Przy odczycie historii runtime rozwija tokeny cytatów w ich miejscach w tekście,
w blokach `[canopy citation N]` (szczegóły w [ui-api.md](ui-api.md#cytaty)).
Cytaty starszych klientów bez zakresów zachowują `quotesNote` przed tekstem użytkownika oraz listę
`Mentioned bots … "Kropek" (bot_id …)` po nim. Model dostaje wybrane ID do
`send_bot_message`, także gdy dwa boty mają tę samą nazwę. Snapshoty i checkpointy
zachowują te dane; ponowienie `client_request_id` zwraca pierwotną turę.

### Modele harnessu

`CreateBot`/`UpdateBot` zachowują identyfikator modelu wybranego harnessu, w tym aliasy
Claude Code (`default`, `opus`, `sonnet` itd.). Modele i efforts pochodzą z katalogu
workera i instancji; własne modele są jawnie konfigurowane w Settings → Providers.
Nie ma mapowania nazw na modele API ani ograniczenia botów Groka do instancji proxy.

### Zgody, pytania i edycja

[Kolejka decyzji](execution.md#kolejka-decyzji-właściciela) korzysta z tych samych
formularzy pytań i zgód co prywatny czat. Pokazuje kontekst źródła karty bez
pobierania wiadomości z rozmów zewnętrznych. Zgoda wątku widoczna także w czacie
bota trafia na listę raz, z wątku. Dla kart bota klient ustawia `bot_approvals_only`
w `AnswerBotApproval`. Powtórne rozstrzygnięcie zwraca zapisany wynik, bez ponownego
wykonania akcji lub wznowienia pracy. **Open chat** przewija do wybranej karty.

Na karcie [dostępu do pulpitu](#dostęp-bota-do-pulpitu) w **Decisions** można
odmówić lub zezwolić na jedno zadanie. Zgodę na przyszłość można zapisać w czacie.

Gdy wątek prosi o zgodę, **Allow once** i **Deny** w czacie bota dotyczą
jednego żądania. Karta Agent Desktop pokazuje aplikację i czynność.
Można też wybrać **Open thread**. W trybie **Full access** bota wątek
nadal może pytać zgodnie z własnym ustawieniem **Threads started by this bot**.
Zmiana tego ustawienia dotyczy kolejnych wątków.

Karta zgody na działanie samego bota: „Needs approval ⌄” (menu polityki bota `safe`/`always`/`full_auto`/`full_access`, zapis przez `UpdateBot`, z potwierdzeniem dla `full_access`),
cel akcji i pola z etykietami. Krótkie wartości są obok etykiety; wielowierszowe lub
dłuższe niż 50 znaków zajmują pełną szerokość. Prompt korzysta z renderera markdown
czatu, pokazuje pierwsze cztery linie i pozwala rozwinąć oraz skopiować całość.
`BotApproval.fields` przenosi wartości osobno, bez dzielenia akapitów po dwukropkach.
**Approve** wykonuje akcję,
**Discard** odrzuca, **Edit** pozwala przepisać podgląd i wysłać własną wersję: to
`AnswerBotApproval{approve:false, answer:<tekst>}`; nic nie jest wykonywane, a model dostaje
wynik `changes_requested` z treścią użytkownika (niezaufaną) i proponuje akcję ponownie.
`ask_user` przyjmuje pojedyncze `question` z opcjonalnymi `options` albo listę `questions`
zawierającą od jednego do czterech takich pytań. Dla pojedynczego `question` kliknięcie opcji
od razu wysyła odpowiedź. Dla listy pytań karta pokazuje po jednym pytaniu i wskazuje postęp.
Właściciel może wybrać opcję, wpisać własny tekst, pominąć pytanie i wrócić do wcześniejszych
wyborów. Pole `multiple: true` przy elemencie listy `questions` pozwala zaznaczyć kilka opcji
i dopisać własną odpowiedź w tym samym kroku. Cały zestaw trafia do bota w jednej odpowiedzi.
Przy każdym pytaniu widzi on zaznaczone opcje w kolejności z karty i dopisany tekst albo informację o pominięciu. Zamknięcie karty lub pominięcie wszystkich pytań odrzuca prośbę. Starszy klient
wyświetla cały zestaw w treści pytania i pozwala odpowiedzieć tekstem.

Zgoda i pytanie mają trwały stan `expired`, jeśli oczekujące wywołanie MCP zostało
anulowane (również po timeoutcie) albo pytająca tura się zakończyła lub została
przerwana. Gateway zwiększa rewizję rozmowy; strumień publikuje zmianę, a karta
zastępuje przyciski neutralnym statusem z zachowaniem wysokości stopki.
Spóźnione Approve, Discard i Edit zwracają `FailedPrecondition: This request expired.`
Blokady bot → tura → zgoda serializują decyzję, wygaszenie i efekt platformowy.
Sama utrata łącza lub wiek prośby nie wygaszają zgody.

### Generowanie kształtu maskotki

`GenerateBotMascot` przyjmuje opis do 400 znaków i opcjonalnie jeden obraz PNG, JPEG lub WebP do 5 MiB. Z obrazem opis może być pusty. Dla nowego bota klient przesyła wybór modelu ze szkicu, a dla istniejącego identyfikator bota. Gateway sprawdza właściciela i wybiera połączonego workera z włączoną instancją. Worker uruchamia jednorazowe `GenerateText` z wybraną instancją, modelem i poziomem rozumowania.

Na iOS i Androidzie wybór obrazu wymaga obsługi `ClientCapabilities.bot_mascot_reference_image`.
Dla bota na połączonym komputerze aplikacja sprawdza też `bot_mascot_reference_image_v1`
na łączu z jego domem. Bez obsługi obrazu nadal można użyć opisu, jeśli dostępne jest generowanie tekstowe.

Worker skaluje obraz, usuwa metadane i przekazuje go jako wejście wizualne do izolowanej sesji. Obsługa wymaga modelu przyjmującego obrazy. W Groku obraz jest dostępny dla instancji natywnej z CLI, które zgłasza obsługę obrazów przez ACP. Po skalowaniu potrzeba co najmniej 8 pikseli na każdym boku i 512 pikseli łącznie. Instancja Groka przez proxy przyjmuje opis. Canopy nie zapisuje obrazu w konfiguracji bota ani w jego rozmowie. Sesja działa bez narzędzi i bez treści rozmowy bota. Zużycie wchodzi do statystyk dostawcy.

Gateway zwraca wersjonowany kontur i wysokość oczu jako wartość dla `BotConfiguration.shape`. Wspólna walidacja ogranicza liczbę poleceń, zakres współrzędnych i położenie twarzy. Przy zapisie gateway ponownie sprawdza kształt. Klienci rysują kontur z własnymi gradientami, kolorem i animacjami. Istniejące identyfikatory kształtów i starsze awatary z hasha zachowują dotychczasową interpretację.

## 7. UI czatu

Kod: `apps/web/src/lib/features/bots`, trasy `routes/bots/[botId]` i
`routes/bots/[botId]/exchanges/[exchangeId]`. Rozmowa wygląda jak komunikator, bez narzędzi,
JSON i składanych logów pracy.

Przy zakończonej wiadomości z szeroką tabelą lub kodem pojawia się akcja
**Open wide preview**, jeśli okno daje treści co najmniej 2 rem dodatkowej
szerokości. Aplikacja mierzy również tabele, które mieszczą się w dymku dzięki
zawijaniu tekstu, bez zmiany wysokości wiersza w rozmowie. Podgląd otwiera
pojedynczą wiadomość w dialogu nad rozmową i zamyka się przyciskiem **Close**
lub klawiszem Escape. Zmiana rozmiaru okna aktualizuje dostępność akcji.

Menu wiersza i przypiętego kafelka, menu rozmowy oraz ustawienia bota mają akcję
**Delete bot** obok **Archive bot** lub **Unarchive bot**. Wspólne potwierdzenie opisuje
zniknięcie bota i rozmowy oraz zatrzymanie pracy, rutyn i przypomnień.

Wiersze botów w sidebarze web/desktop nie pokazują pigułki komputera. Lokalne i zdalne
boty mają tę samą wysokość 52 px; slot nieprzeczytanych wiadomości i położenie czasu są stałe.
Niedostępny bot pozostaje przygaszony, a tekst „Read-only” z powodem trafia do tekstu
dostępnego dla czytnika ekranu. Nagłówek rozmowy również nie powtarza pigułki komputera;
tytuł zachowuje dostępny opis „Read-only. {reason}” przy niedostępności domu.
Nazwa komputera zostaje w szczegółach, ustawieniach i przy przenoszeniu bota,
gdzie wskazuje miejsce wykonywania akcji.

Kafelek przypiętego bota i wiersz na liście pokazują przy awatarze plakietkę „Working”,
także podczas wykonania rutyny lub tury ze Slacka. `ListBots` i `OverviewUpdate.bot`
przenoszą `Bot.executing`, stan potwierdzonej pracy bota, niezależny od `BotConversation.working`
sterującego przyciskiem Stop w czacie. Kolejka i oczekiwanie na odpowiedź, zgodę lub
workera wygaszają plakietkę do wznowienia pracy. Po utracie połączenia panel czeka
na aktualny stan. Przy ograniczonym ruchu etykieta jest statyczna.
Pełna lista i aktualizacja overview mogą ustawić lub usunąć oczekującą zgodę i stan
wykonania. Odpowiedź rozmowy, potwierdzenie odczytu i zapis konfiguracji aktualizują
odpowiednie pola, zachowując te dwa wskaźniki.

Gateway odczytuje potwierdzenie startu z dziennika
workera i stan jego łącza. Po ponownym połączeniu czeka na zapis brakujących zdarzeń.
Łącze otwarte przed aktualizacją potwierdza obecność przy następnym połączeniu.
Po awarii bez zamknięcia łącza potwierdzenie obecności wygasa najpóźniej 45 s od
ostatniego sygnału workera, a wcześniej, jeśli wygaśnie lease tury. Lista pomija
zapamiętany stan pracy botów z niedostępnego domu lub domu w trakcie odświeżania.

- **Dymki** (`ChatBubble`, `MessageRow`): Twoje wiadomości w ciemnym neutralnym kolorze
  (zinc‑900; w trybie ciemnym jasne zinc‑100), bota na miękkiej szarości (zinc‑100 / zinc‑800).
  Kolejne wiadomości jednego nadawcy w odstępie < 5 min tworzą serię: mniejsze odstępy,
  ciaśniejsze narożniki od strony sąsiadów, awatar tylko przy ostatniej. Awatar bota
  jest wyrównany do dolnej krawędzi dymka. Maksymalna szerokość dymków
  bota i kart pytań/zgód podąża za Appearance → Chat width: 90% kolumny domyślnej
  (48rem), 92% szerszej (60rem). W trybie Full rozmowa i kompozytor są wyśrodkowane
  w kolumnie do 72rem, z dymkami do 92%, aby strony rozmowy nie rozchodziły się na krańce
  ekranu. Na telefonie ogranicza je dostępna szerokość. Krótkie wiadomości obu stron dopasowują
  szerokość do treści, również w seriach jednego nadawcy; karty zachowują wspólną szerokość.
  Prywatna odpowiedź pojawia się po pierwszej pełnej linii treści. Kolejne linie
  odsłaniają się z animacją w tym samym rendererze Markdown co wątki. Zapisana
  wiadomość pokazuje cały tekst, także końcówkę bez znaku nowej linii.
  Strumieniowana odpowiedź trafia po ostatnim wpisie rozmowy, w tym po karcie
  pytania lub zgody. Karta i odpowiedź zachowują tę kolejność po zapisie na
  webie, Desktopie, iOS i Androidzie.
  Podczas strumieniowania dymek może rosnąć, ale zachowuje największą osiągniętą szerokość,
  aby ponowne parsowanie markdown nie powodowało zwężania. Limit nadal reaguje na zmianę
  szerokości okna. Po zakończeniu odpowiedź dopasowuje się do treści; miejsce na akcje jest zarezerwowane.
  Akapity i listy markdown mają limit 78ch, tabele i kod korzystają z całej szerokości dymka.
  W webie i Desktopie szerokie tabele przewijają się poziomo wewnątrz dymka.
  Linki w odpowiedzi i odnośniki typu `web` pod nią domyślnie pokazują ikonę witryny.
  Ustawienie **Website icons in messages** w **Appearance** dotyczy też wątków
  na tym urządzeniu.
  Twoje wiadomości pozostają po prawej, do 36rem. Dymek pokazuje nazwę bota z awatarem
  tylko w zakresie zapisanej wzmianki, a bota rozpoznaje po jej ID. Nazwa wpisana
  w zwykłym tekście, także w odpowiedzi bota, zachowuje formatowanie autora. `CitationChip` pokazuje
  cytaty w tekście. W Twoich wiadomościach etykieta, ikona i obrys fokusu używają
  koloru tekstu dymku. Komentarz jest widoczny w dymku zaraz po znaczniku,
  a pełny cytowany fragment i źródło są w podglądzie. `MessageQuotes`
  zachowuje bloki starszych klientów bez zakresów nad treścią.
  W webie i Desktopie pod wiadomością widać godzinę wysłania. W serii jednego
  nadawcy wiadomości zapisane w tej samej minucie mają jedną godzinę pod ostatnią
  z nich. Najechanie na godzinę pokazuje pełną datę. Czytnik ekranu ma dostęp do
  daty i godziny każdej wiadomości.
  W prywatnym czacie mobilnym godzina pojawia się po prawej podczas przesuwania rozmowy w lewo.
  Każda [publikacja w komunikatorze](#wspólna-rozmowa-i-adres-odpowiedzi)
  pokazuje godzinę w swoim wierszu, również na telefonie.
  Czas jest lokalny i uwzględnia ustawienie **Time format**.
- **Separatory czasu**. W webie i Desktopie na początku i po zmianie dnia
  widać samą datę, np. „Today”. Po co najmniej godzinie ciszy tego samego dnia
  wiadomości dzieli większy odstęp. Przy wpisach bez własnej godziny pokazuje ją
  separator. Na telefonie separator pokazuje dzień, a po takiej przerwie samą godzinę.
  Grupy publikacji mają datę w nagłówku i pomijają te separatory.
- **Czytanie historii**. W webie i Desktopie po przewinięciu prywatnej rozmowy
  w górę awatar i nazwa zajmują jeden wiersz. Powrót do najnowszych wiadomości
  przywraca pełny nagłówek. Nowe wiadomości pojawiają się bez przesuwania czytanego
  fragmentu. Przy włączonym ruchu nowy dymek stopniowo się pojawia. Potwierdzenie
  wysyłki i zakończenie transmisji odpowiedzi nie powtarzają tego efektu.
  W aplikacji mobilnej na Androidzie nagłówek ma zawsze jeden wiersz.
  Na iOS zwija się razem z polem pisania podczas czytania historii.
- **Załączniki**. Gdy wiadomość zawiera tylko plik, akcje
  wiadomości są przy pliku. **Reply** cytuje jego nazwę i zachowuje odnośnik do
  wiadomości. **Copy text** w webie i Desktopie oraz **Copy message** na
  telefonie są dostępne tylko przy treści tekstowej.
  [Podgląd i pobieranie](ui-api.md#szkice-i-załączniki-botów)
- **Odpowiedzi**. W prywatnym czacie odpowiedź na
  [zaparkowane pytanie](#parkowane-pytania-i-zgody) widać po prawej w miejscu
  wpisu wznawiającego pracę bota. **Your answer** przewija rozmowę do pytania
  i na chwilę je wyróżnia. Dymek pozostaje widoczny także między zwiniętymi
  zdarzeniami. Potrzebne są pytanie, odpowiedź i potwierdzone przez gateway
  [powiązanie wpisów](ui-api.md#szkice-i-załączniki-botów).
  W pozostałych przypadkach odpowiedź zostaje przy pytaniu. Rozpoznane wznowienie
  można rozwinąć przez **Question answered**. Zwykłe przypomnienia zachowują treść.
  Czas utworzenia pytania nie służy jako godzina odpowiedzi.
- **Zdarzenia w czacie**: co najmniej dwa kolejne wpisy, w tym przebieg
  rutyn i akcje zatwierdzone przez stałą regułę,
  są domyślnie zwinięte pod **Show N events**. Po rozwinięciu szczegóły i linki
  są dostępne w kolejności chronologicznej. Pojedynczy wpis widać od razu.
  Wiadomość, pytanie, zwykła karta zgody, błąd i separator kończą grupę.
- **Status na żywo** (`BotStatusRow`): pod ostatnią wiadomością awatar bota i status.
  Przy włączonych animacjach przez **Working…**, **Typing…** i **Waiting for a thread result**
  przesuwa się delikatny połysk. Zmiana frazy ma krótkie przejście. Statusy
  **Waiting for you** i **Waiting for a worker** mają statyczny tekst.
  Nagłówek pokazuje tylko awatar, nazwę i model. Żywe maskotki dostają
  stan z rozmowy (`stateForStatus`, błąd, nowa wiadomość jako `event`).
  Lista boczna i przypięte kafle przekazują `working`, gdy bot wykonuje turę.
  Stany przechodzą płynnie, bo każdy kanał mimiki dąży do celu w każdej klatce
  (`packages/ui/src/mascot-expression.ts`). W spoczynku maskotka mruga, rozgląda się i przechyla
  głowę za wzrokiem. W webie i Desktopie pomiędzy gestami pozostaje nieruchoma.
  Ciągły oddech w spoczynku zachowują podgląd wyglądu i aplikacja mobilna. Przy pracy ciało sprężyście zwija się w środkową kropkę
  trzykropkowego loadera w kształcie i kolorze bota, a fala przechodzi przez kropki.
  Przy pisaniu maskotka kiwa się i wodzi oczami wzdłuż linii, przy czekaniu patrzy
  na pole wiadomości i lekko się kołysze, a po błędzie przymyka oczy i opada.
  Koniec tury (`done` albo powrót z pracy do spoczynku) wyskakuje z loadera
  z podskokiem, sprężystym lądowaniem i zamkniętymi oczami ∩ ∩. Małe awatary,
  ograniczony ruch i wyłączone **Animated mascots** pokazują statyczny rysunek.
- **Akcje wiadomości**: Reply i Copy pojawiają się obok dymka po
  najechaniu lub fokusie. Na ekranach dotykowych w webie i Desktopie ostatnia
  wiadomość serii ma skrót do [reakcji](#reakcje-w-prywatnym-czacie).
  Przytrzymanie dowolnej wiadomości otwiera menu dostępnych akcji, w tym **React**
  dla zapisanych odpowiedzi bota. Reply dodaje token z widocznym tekstem wiadomości w miejscu kursora,
  bez znaczników markdown. Zaznaczenie fragmentu odpowiedzi pokazuje **Cite** (także
  Alt+Q); wspólne `CiteLayer` i `EditorCitations` pozwalają edytować fragment,
  dodać komentarz i usunąć cytat. Szkice botów mają osobne klucze `bot:<id>`.
- **Bot ⇄ bot**: kolejne wiadomości wymian w czacie zwijają się do linii „Messaged ‹A› and
  ‹B›”, „Message from ‹A›”, „N messages with ‹A›”. Chip prowadzi do widoku wymiany
  „A ⇄ B”: wiadomości z nazwami i awatarami po lewej, separatory czasu, „Close chat” (i Esc)
  wraca do czatu bota. Odpowiedź bota dla Ciebie pozostaje zwykłym dymkiem.
- **Błędy** (`ChatErrorLine`, wspólny `FailureNotice` dla botów i wątków): klasa błędu
  określa wyjaśnienie i akcje: **Sign in on that worker** dla native loginu,
  **Open provider settings**, **Change model**, **Change worker**,
  test proxy i **Retry** (także po naprawieniu konfiguracji). Link logowania wskazuje
  konkretną instancję i przypięty worker. **Show details** pokazuje źródło, kod
  i bezpieczny komunikat z kopiowaniem.
  `BotMessage.error_code/error_source` są utrwalane w migracji `0069_bot_errors`.
  Klasy domenowe obejmują auth, brak CLI, model, limity, sieć, uciętą odpowiedź,
  zakończenie procesu, konfigurację, niedostępnego dostawcę i błąd wewnętrzny.
  Boty i wątki używają `classifyFailure`. Natywny `error_code` pozostaje w journalu
  i `bot_harness_turns`; addytywne `TurnFinished.error_class` i migracja
  `0071_bot_harness_errors.sql` zachowują klasę przed usunięciem prozy providera.
  Granica `ProviderFailure` przenosi klasę i źródło z runtime'u harnessów do rozmowy.
  Szczegóły nie zawierają endpointów, stderr ani sekretów; surowe komunikaty błędów
  modeli nie są zapisywane w gatewayu.
  Lista boczna pokazuje „Couldn't reply”.
  Logi gatewaya i workera zapisują klasę/źródło błędu tury, a gateway również
  wynik zakończonej próby narzędzia: sukces, błąd, odmowę, edycję, wygaśnięcie
  lub przerwanie. Log wyniku powstaje po odczycie zatwierdzonego wyniku, więc
  błąd dispatchu po commicie nie zmienia sukcesu w porażkę. Zapisane wywołanie
  odtworzone po reconnect nie tworzy kolejnego logu wykonania. Bez treści,
  argumentów, identyfikatorów i nazw connectorów; bezpieczne kategorie zachowuje
  [eksport diagnostyki](diagnostics.md).
- **Composer** (`BotComposer`): jedna zaokrąglona „pigułka”: „+” (**Attach files**),
  wspólny `MentionEditor` z Threads zamiast textarea.
  Przyciski załączania i wysyłania są wyśrodkowane w pionie w jednej linii, a po
  rozwinięciu pola są wyrównane do dołu.
  Markdown na żywo: pogrubienie, kursywa, kod inline i bloki kodu; wklejanie jako czysty tekst.
  Podpowiedź „Message” pomija nazwę bota w panelu węższym niż 480 px
  lub gdy nazwa ma ponad 24 znaki.
  Pole rośnie do `min(40dvh,16rem)`. Dopiero po osiągnięciu limitu ma
  stylowane przewijanie. Wiele linii lub cytaty zmieniają pigułkę w zaokrąglone pole,
  z przejściem promienia na tokenach ruchu i obsługą reduced motion. Przycisk wysyłki
  jest stale widoczny i uaktywnia się, gdy można wysłać tekst, cytat lub załącznik.
  Enter wysyła, Shift+Enter dodaje nową linię. Na klawiaturze dotykowej Enter dodaje
  nową linię. W webie, Desktopie i aplikacji mobilnej po użyciu „Send” wiadomość od razu widać
  w rozmowie. Pod dymkiem widnieje „Sending…”. Pole jest
  puste i chwilowo zablokowane podczas [zapisu i wysyłania szkicu](#szkice-i-załączniki-w-rozmowie).
  Przy błędzie treść wraca do pola. Na telefonie ponowne wysłanie bez edycji
  korzysta z tego samego identyfikatora żądania.
  W webie i Desktopie po błędzie wysyłki „Send again” ponawia
  wiadomość z tym samym `client_request_id`. Po zmianie szkicu niewysłaną
  wersję widać w rozmowie jako „Not sent”.
- **Autouzupełnianie**: tylko `@`, pozostałe boty użytkownika bez bieżącego: awatar,
  kolor, nazwa, model jako opis, filtr fuzzy. ↑↓ i Enter/Tab wybierają, Esc zamyka;
  dotknięcie wybiera bez utraty fokusu. Desktop ma popover, telefon/wskaźnik coarse panel
  nad edytorem wewnątrz composera. Pliki mają plakietki załączników; brak przeglądania
  systemu plików, skillsów oraz wyzwalaczy `/`, `$`, `#`.
  `MentionSourceSet` oddziela edytor od źródeł. Typowany `BotMentionRegistry` ma grupy
  `bots` i `connectors`; druga pobiera połączone konta z grantów bieżącego bota.
  Źródła implementują `search(query) → MentionOption[]`. Chip np. „GitHub · work”
  wskazuje konto modelowi; gateway waliduje ID/grant i zapisuje kanoniczną etykietę.
  `botAvatarHtml` współdzieli wygląd awatara xs z `BotChip`.
- **Przewijanie**: czat podąża za nową treścią (wiadomości, karty, status) tylko gdy jesteś
  na dole (ResizeObserver); przewinięty w górę pokazuje przycisk „Jump to the latest message”.
  Etykiety `sr-only` są pozycjonowane względem przewijanego logu — wcześniej wydłużały
  dokument i przewijała się cała strona.
- **Ruch**: nowe wpisy wchodzą przez `rise` (tylko te, które przyszły po otwarciu czatu),
  status przez `rise`/`swap`, przycisk wysyłki przez `iconSwap`, akcje przez opacity z
  opóźnieniem intencji — tokeny z `layout.css`/`motion.ts`. `prefers-reduced-motion`
  wyłącza przesunięcia, blur i shimmer.
- **Dostępność**: `role=log` rozmowy (polite), `role=status` dla stanu bota, karty jako
  regiony nazwane pytaniem/akcją, litery opcji jako skróty, cele dotykowe 48 px
  (`TouchTarget`) na urządzeniach dotykowych.
- **Tworzenie**. **Create bot** otwiera `CreateBotWizard` z sześcioma rolami,
  w tym **Custom assistant** do ręcznej konfiguracji. `oncreate` zapisuje
  instrukcje właściciela przez `CreateBot` i otwiera rozmowę. Przykładowe zadanie
  wypełnia pusty szkic i czeka na wysłanie. Adapter `botCreationInstances`
  (`features/bots/live.ts`) wybiera dostępność według
  katalogu harnessu (klucz `CLAUDE:id` / `CODEX:id` / `GROK:id`). Native i proxy
  są dostępne. Wykonanie wymaga workera. Przed zapisem można zmienić nazwę,
  wygląd, model i workera. Otwarcie kreatora pobiera
  definicje ponownie i pokazuje stan ładowania. Zmiany instancji,
  modeli i wersji konfiguracji odświeżają dane bez przechodzenia do Threads.
  [API komponentów](bots-wizard.md#api)
- **Sidebar**. Najpierw widać przypięte boty jako duże awatary z gwiazdką i nazwą,
  potem rozmowy z awatarem, nazwą, czasem i podglądem przez `MarkdownSnippet`.
  Sidebar i czat korzystają ze wspólnej listy (`bot-list.svelte.ts`).
  Pusty stan ma akcję
  **Create bot** (`/bots?create=1`). Strona Bots wyjaśnia, kiedy wybrać wątek,
  a kiedy wrócić do stałej rozmowy z botem. Link z parametrem `create` pomija
  przywracanie ostatniej rozmowy. Zamknięcie kreatora usuwa parametr z adresu.
  Tło zaznaczenia wskazuje tylko otwartą rozmowę i pozostaje widoczne na hoverze;
  praca bota nie dodaje tła. Fokus klawiatury ma osobny obrys.
- **Ustawienia** (`settings/BotSettingsHost`, jeden host w głównym layoucie): **Edit bot** w profilu
  lub menu nagłówka i sidebara otwiera dialog,
  na telefonie dolny panel. Sekcje: Appearance (wspólne `EditBotAppearance`, własny hex),
  Instructions, Model (instancja, model harnessu, effort, Runs on), Permissions, Connections i Danger zone.
  Zapis `UpdateBot` optymistycznie aktualizuje wspólną listę, nagłówek i awatar; błąd cofa
  podgląd i zostaje przy formularzu. Niedostępny katalog nie zmienia modelu przy edycji wyglądu.
  Connections pokazuje konta dostępne dla bota i link do widoku Connectors.
  Granty, OAuth/tokeny, test i reconnect ustawia się przy koncie; zmiana grantu działa od razu.
- **Archiwum**: główna akcja usuwania z listy, dostępna z obu menu i ustawień, z toastem
  **Undo**. Wiersz web/desktop pokazuje też szybkie **Archive** (w archiwum **Unarchive**)
  po najechaniu lub ustawieniu fokusu, w zarezerwowanym dolnym slocie licznika.
  Czas i „…” używają tej samej zamiany co licznik i Archive oraz wiersze wątków:
  wspólne tokeny ruchu w obu kierunkach, bez opóźnienia i bez przesunięć tekstu.
  Slot czasu pozostaje zarezerwowany także przed pierwszą wiadomością; otwarte menu
  utrzymuje oba przyciski widoczne. Odstępy listy wynikają ze wspólnego guttera sidebara
  opisanego w [ui-scale.md](ui-scale.md).
  Akcja korzysta z tego samego handlera co menu, nie otwiera rozmowy i po powodzeniu
  przenosi fokus do sąsiedniego wiersza. Bez hovera lub z grubym wskaźnikiem pozostaje menu;
  ograniczenie ruchu wyłącza przenikanie ikon. Sekcja **Archived bots · N** jest zwijana. Otwarta rozmowa jest tylko do odczytu:
  zamiast composera ma „‹Bot› is archived” i **Unarchive**; nie oferuje odpowiedzi ani ponawiania.
  **Delete bot…** w archiwum i Danger zone wymaga potwierdzenia utraty rozmowy. Historyczne
  linie wymian w innych czatach pokazują neutralne „a deleted bot”, bez niedziałającego linku.

## 8. Weryfikacja i dalsza praca

Testy z prawdziwym Codexem przez CLIProxyAPI uruchamiaj z katalogu głównego.
Przekaż adres i klucz przez `CANOPY_LIVE_CLIPROXYAPI_URL` oraz
`CANOPY_LIVE_CLIPROXYAPI_KEY` w prywatnym środowisku testowym.
W `CANOPY_LIVE_CODEX_MODEL` wskaż model tekstowy dostępny w profilu.
Model głosowy wybiera Codex. Poniższe testy korzystają z odrębnych
gatewayów SQLite i danych przykładowych.

- `CANOPY_LIVE=1 CANOPY_LIVE_BOT_AUTOMATION=1 bun test tests/integration/bot-browser-device.live.test.ts`
  sprawdza obsługę lokalnego formularza w Chromium, wybór udostępnionego telefonu,
  zapamiętanie zgody, odmowę dla innego celu, podgląd i zatrzymanie bez wątków.
  Worker testowy uruchamia agent-browser 0.43.0 na stronie pod adresem pętli
  zwrotnej i symuluje urządzenia. Ścieżki do programów można podać przez
  `CANOPY_LIVE_BROWSER` i `AGENT_BROWSER_EXECUTABLE_PATH`. Na systemach Unix
  wybierz krótki prywatny `TMPDIR`. Pełna ścieżka gniazda przeglądarki wraz
  z nazwą sesji może mieć do 103 bajtów.
- `CANOPY_LIVE=1 CANOPY_LIVE_BOT_DESKTOP=1 bun test tests/integration/bot-desktop.live.test.ts`
  sprawdza wybór między Agent Desktop i Canopy Browser na tym samym komputerze,
  izolację zwykłej strony, korektę numeru sprawy, zapamiętanie zgody przy pracy
  w Teams i jej użycie w Excelu. Sprawdza odmowę przed pierwszą operacją,
  wybór jednego z dwóch komputerów, zatrzymanie przy logowaniu w Brave
  i wpisanie nazwy koloru widocznego wyłącznie na zrzucie okna.
  Prywatne zadania Desktop przebiegają bez wątku, katalogu roboczego
  i dostawcy modelu na komputerze docelowym. Test sprawdza ponowny wybór komputera, odrębną
  zgodę na kolejne zadanie i brak dostępu do innych wątków.
  Skryptowany worker gRPC symuluje Maca.
  Test nie otwiera okien właściciela ani nie sprawdza uprawnień systemowych.
- `CANOPY_LIVE=1 CANOPY_LIVE_BROWSER_HANDOFF=1 bun test tests/integration/thread-browser-handoff.live.test.ts`
  sprawdza przekazanie kontroli i powrót do pracy na lokalnych stronach.
  W scenariuszu koszyka sprawdza też, czy klient czatu otrzymuje obraz sklepu
  z właściwej tury i czy źródło znika przed przejęciem przeglądarki.
  Podaj bezwzględną ścieżkę do agent-browser w `CANOPY_LIVE_BROWSER`
  i w razie potrzeby do Chrome w `CANOPY_LIVE_CHROME`.
  W tym samym pliku `CANOPY_LIVE_BROWSER_VAULT=1` włącza testy logowania
  z sejfu, w tym powrót do zadania po zmianie tematu i zgodzie właściciela.
- `CANOPY_LIVE=1 CANOPY_LIVE_THREAD_SKILL=1 bun test tests/integration/thread-skill.live.test.ts`
  sprawdza szkic skilla po korekcie i odwołaniu części procedury w tym samym
  wątku, edycję i zapis w bibliotece bez przypisania do komputerów.
- `CANOPY_LIVE=1 CANOPY_LIVE_BOT_CALL=1 bun test tests/integration/bot-call.live.test.ts`
  podaje syntetyczną mowę klientowi WebRTC w Chromium i sprawdza, czy ostatnie
  słowo po zakończeniu rozmowy występuje w transkrypcji dokładnie raz.
  Wymaga Chrome lub Chromium, eSpeak albo FFmpeg z filtrem `flite` oraz
  obsługi `POST /v1/live` i WebSocket `/v1/live/{call_id}` przez proxy.

`CANOPY_LIVE=1 CANOPY_LIVE_BOT_THREAD_ANSWER=1 bun test tests/integration/bot-thread-answer.live.test.ts`
sprawdza przekazanie decyzji z karty do zakończonego wątku. Bot działa z Codexem przez
CLIProxyAPI. Testowy worker gRPC zadaje pytanie, kończy turę i odbiera odpowiedź po zgodzie.
Test sprawdza też, czy ponowienie obu decyzji pozostawia tylko jedną turę z odpowiedzią.
Nie łączy się z usługą CI.

`tests/integration/bot-platform-tools.test.ts`: testy gatewaya na SQLite
i skryptowanym workerze: projekt → workspace → wątek, ścieżki absolutne, wyszukiwanie,
harmonogramy create/edit/conflict/pause/resume/cancel i new_thread round robin,
fork/interrupt/goal, instancje bez env values, ustawienia i tworzenie bota, pytania/tło,
zgody i odmowy destrukcji, archiwizacja projektu z wątkami i harmonogramami, odrzucanie
argumentów sekretów i pól spoza schematu, izolacja właściciela, rollback w środku akcji oraz ponowienie
tego samego zapisanego wywołania przez nową instancję gateway przed i po commicie.
`bot-platform-tools.live.test.ts` przez `useLiveProxy`: **Codex / CLIProxyAPI** otrzymuje
naturalną prośbę o nowy projekt na `stack-worker` w istniejącym katalogu i wątek z `pwd`.
Test potwierdza projekt, workspace, jeden wątek, wykonanie `pwd` w transkrypcie,
wynik i odpowiedź bota po follow-upie.
Osobna baza SQLite, gateway, prawdziwy worker oraz katalogi testowe; bez prywatnego stacka live
i portów istniejącego stosu. Sekrety ładowane wyłącznie z pliku poza repozytorium.

- Jednostkowe: `apps/gateway/src/bots/policy.test.ts`; decyzje zgód,
  przeskoki, opis statusu i odrzucenie lokalnych możliwości.
- Harnessy: `tests/integration/bots-harness.test.ts` — rzeczywisty WorkerHost i fake
  CLI wszystkich trzech providerów, MCP ze zgodą, offline/reconnect, restart,
  deduplikacja, retry, utrata sesji oraz przejście starego bota na workera.
  `apps/worker/src/bots/{isolation,grok-transcript}.test.ts` przechwytują schematy
  rzeczywistych CLI i sprawdzają natywny transkrypt Groka bez zewnętrznej inferencji.
  `tools/direct-inference.test.ts` chroni źródła przed ponownym dodaniem HTTP inferencji.
  `bots-stop.test.ts` sprawdza Stop dla trzech fake harnessów, częściową odpowiedź,
  zamknięcie procesu, kolejną/kolejkowaną wiadomość, spóźnione zdarzenia, izolację
  właściciela oraz Stop offline z restartem gatewaya i workera. `linked-agents.test.ts`
  obejmuje Stop wysłany z innego komputera do domu bota.
  `bot-adapters-stop.test.ts` sprawdza zamknięcie blokującego CLI przed zakończeniem
  adaptera oraz brak ponownego uruchomienia z już anulowanym sygnałem.
- Integracyjne: `tests/integration/bots.test.ts`, prawdziwy plik SQLite, skryptowany
  model i worker, lokalny serwer HTTP MCP wyłącznie w teście. Tworzenie i deduplikacja,
  wznowienie generacji, przerwane MCP bez powtórzenia, zgody/odrzucenie/pytania z opcjami,
  edycja zgody (`changes_requested`, nic nie wykonane), wymiana botów, powiadomienia workera
  po restarcie, przerwanie i usunięcie, aliasy przy zapisie i w runtime, `failed` i `RetryBot`;
  strukturalne wzmianki i cytaty: zapis i historia modelu, nazwy jednakowe i podrobione,
  cudze/usunięte/brakujące ID, zakresy UTF-16, limity, cytat bez tekstu i idempotencja.
  `bots-settings.test.ts`: nowe pola `UpdateBot`, walidacja i wyścig nazw, `update_self`
  z append/replace, izolacja własnego bota, zatwierdzenie/odrzucenie modelu i polityki,
  trwałość po odtworzeniu runtime, wpis przed/po oraz archiwizacja: przerwanie generacji,
  blokada wiadomości, pauza/wznowienie pobudki, porzucenie powiadomień, usunięcie przypięcia
  i ukrycie po soft delete.
- Live: `tests/integration/bots.live.test.ts` przez `useLiveProxy`: **Claude i Codex**
  odpowiadają na czacie, odmawiają lokalnego `ls`, tworzą wątek na prawdziwym workerze
  stosu testowego i dostają jego wynik jako nową turę. `bots-alias.live.test.ts`: prawdziwy
  katalog Claude przez CLIProxyAPI, wizard zachowuje alias `default`, bot
  utworzony z `default` odpowiada, a bot z aliasem zapisanym w bazie również. Izolowane porty
  i katalogi przez `@canopy/testing`; istniejący prywatny stack live i jego porty nie są używane.
  `bots-settings.live.test.ts`: prawdziwy model przez `useLiveProxy` zmienia swoją nazwę
  i zapamiętuje angielskie odpowiedzi po prośbie użytkownika; następna polska wiadomość
  dostaje angielską odpowiedź z nową nazwą.
- Live wzmianek: `bots-mentions.live.test.ts`, `useLiveProxy`, rzeczywisty CLIProxyAPI:
  „ask @Kropek how he's doing” ze strukturalną wzmianką powoduje jedno `send_bot_message`
  z dokładnie wybranym `bot_id` i odpowiedź Kropka w wymianie. Bez kluczy/hostów w repo.
- Dowody izolacji harnessów: test przechwycenia requestu i live opisane w sekcji 1.
  Sekrety live pochodzą wyłącznie z pliku środowiska poza repozytorium; brak wartości
  w kodzie, commitach, wynikach testów i dokumentacji.
Przy zmianie UI sprawdzamy dotknięte widoki zgodnie z [polityką repozytorium](../AGENTS.md#testing-policy).
Dobierz przypadki do zmiany, np. karty interakcji, Edit/Retry, archiwum, Undo lub
kontrolki kompozytora.

Dalej: reakcje i odpowiedzi w API, liczniki nieprzeczytanych, harmonogramy cykliczne
botów, kompakcja kontekstu, stronicowanie i wirtualizacja długich rozmów.

## Szybkość wykonania

`BotConfiguration.service_tier` zachowuje wybór w JSON konfiguracji i trwałej
komendzie harnessu. Pusty wybór korzysta z profilu, `default` wymusza Standard,
a przyspieszenie musi pochodzić z katalogu modelu danej instancji i workera.
Zmiana trybu wywołuje tę samą ścieżkę handoff co zmiana modelu i wysiłku.
Kontrakt: [protocol.md](protocol.md#szybkość-wykonania-dostawcy).
