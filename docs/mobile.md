# Canopy na iOS i Android

Status (2027-01-02, kod źródłowy). Aplikacja pokazuje [pochodzenie wątków i wiadomości z MCP](external-mcp.md#wiadomości-z-mcp)
oraz wyróżnia skróty w ich treści.
Dostępność zależy od [wydania](release.md).

Status (2027-01-02, kod źródłowy). Zwinięta sekcja **Archived** pobiera
tylko licznik. Ukrycie listy wątków wstrzymuje pobieranie archiwum.
Dostępność zależy od [wydania](release.md).

Status (2027-01-01, kod źródłowy). [Proponowane odpowiedzi](ui-api.md#proponowane-odpowiedzi)
wyróżniają skróty [Playful mode](#playful-mode) i przekazują stan przełącznika
z chwili wyboru. Dostępność zależy od [wydania](release.md).

Status (2026-12-30, kod źródłowy). Oś wątku pokazuje [zdarzenia watchdogów procesów](execution.md#watchdogi-procesów)
jako wpisy systemowe na początku nowej tury lub między grupami pracy trwającej tury.
Podczas dostarczania tych zdarzeń aplikacja pomija status wysyłania wiadomości użytkownika.
Dostępność zależy od [wydania](release.md).

Status (2026-12-29, kod źródłowy). Menu wątku na liście i w rozmowie pozwala
[odłączyć wątek](threads.md#odłączanie-wątku) lub ponownie połączyć go ze źródłem.
Dostępność zależy od [wydania](release.md).

Status (2026-12-29, kod źródłowy). [Fork from here](threads.md#fork-od-tury-fork-from-here)
i [odpowiedzi na pytania asynchroniczne](agent-bus.md#pytania-platformy-ask_user-i-get_answers)
przekazują wybór modelu z kompozytora. Formularz pytania wątku bocznego
otwarty z wątku głównego pomija wybór rodzica.
Dostępność zależy od [wydania](release.md).

Status (2026-12-29, kod źródłowy). [Oś czasu Creative](#oś-czasu-creative)
obsługuje podglądy Remotion z workera, zmianę rozmiaru paneli, zwijanie warstw,
przełączanie wersji, wybór klatek, cytaty w szkicu i śledzenie wskazań agenta.
Dostępność zależy od [wydania](release.md).

Status (2026-12-27, kod źródłowy). Na iOS podczas [pierwszej tury nowego wątku](#przygotowanie-nowego-wątku)
wiadomości pozostają pod nagłówkiem przy otwieraniu i chowaniu klawiatury,
dopóki mieszczą się nad polem wiadomości. Dostępność zależy od [wydania](release.md).

Status (2026-12-27, kod źródłowy). [Kompozytor](#szkice-i-kompozytor) zachowuje
fokus, gdy agent zaczyna lub kończy pracę albo gdy inne urządzenie przejmuje
wcześniejszą wersję edytowanego szkicu. Dostępność zależy od [wydania](release.md).

Status (2026-12-27, kod źródłowy). Przy [doczytywaniu historii](#wyświetlanie-rozmowy-i-nawigacja)
telefon czeka na treść wcześniejszych tur celu, także gdy agent wznowił pracę
bez nowego pytania. Dostępność zależy od [wydania](release.md).

Status (2027-01-01, kod źródłowy). Natywny [Autoresearch](#autoresearch) na iOS
i Androidzie pozwala zacząć od celu badania i wybrać planowanie z agentem lub
ręczną konfigurację. Obsługuje cele dla zbiorów, przewijanie długich wiadomości
i powrót do szkicu w trakcie planowania. Udostępnia walidację, szablony, scenariusze v2,
wybór uprawnień agentów, tysiące rund, warunki zakończenia, mapę z grupami,
przypięcia i porównania hipotez oraz eksport wyników partiami. Obsługuje
automatyczny dobór agentów, podgląd ich pracy na żywo, workery z puli, mapę maszyn i wersje plików.
Jeśli propozycja planu wymaga poprawy, aplikacja podpowiada treść odpowiedzi.
Wątki badań mają osobny filtr. W szczegółach badania można usunąć zakończony przebieg.
Wymaga gatewaya z metodą `Autoresearch`. Dostępność zależy od [wydania](release.md).

Status (2026-12-26, kod źródłowy). Na iOS i Androidzie [kompozytor](#szkice-i-kompozytor)
nowego wątku znów grupuje model, wysiłek, szybkość i uprawnienia w jednym menu.
**Review access** pokazuje zakres dostępu w osobnych sekcjach. W otwartym
wątku skróty podczas pisania korzystają z miejsca nazwy komputera i gałęzi.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-27, kod źródłowy). Na iOS i Androidzie domyślnie włączony
[Playful mode](#playful-mode) pozwala poprosić agenta o delegowanie zadań,
pracę równoległą lub dokładniejszą analizę. Dotknięcie frazy w kompozytorze
pokazuje wskazówkę przed wysłaniem. Dotknięcie wyróżnionej frazy w historii
pokazuje instrukcję zapisaną przy wysyłce.
Zmiana wymaga nowej kompilacji aplikacji.
Dostępność zależy od [wydania](release.md).

Status (2026-12-26, kod źródłowy). Natywne aplikacje iOS i Android udostępniają
[Explore Canopy, przykłady i pomoc](#pierwsze-zadanie-i-odkrywanie-funkcji),
karty przeglądu dnia w [Today](threads.md#przegląd-dnia), ponowne używanie poleceń i wspólne z webem ustawienie **Tips and examples**. Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-26, kod źródłowy). Na iOS i Androidzie [filmy w rozmowie](#filmy-agenta)
mają okładki z początkowych klatek, także w starszych wiadomościach. Okładka
i odtwarzacz dopasowują się do proporcji filmu, a po obrocie urządzenia
odtwarzacz uwzględnia nowy rozmiar podglądu. Generowanie okładek wymaga nowej
kompilacji aplikacji. Dostępność zależy od [wydania](release.md).

Status (2026-12-26, kod źródłowy). Na iOS i Androidzie zgoda na polecenie
w [stałej powłoce wątku](execution.md#stała-powłoka-wątku) lub przez SSH dotyczy tylko tego wywołania.
Dostępność zależy od [wydania](release.md).

Status (2026-12-26, kod źródłowy). Na iOS i Androidzie
[proponowane odpowiedzi](ui-api.md#proponowane-odpowiedzi) zachowują wybrany model,
wysiłek, szybkość i tryb uprawnień następnej tury. Dostępność zależy od [wydania](release.md).

Status (2026-12-25, kod źródłowy). Na iOS i Androidzie nad odpowiedzią widać
do dwóch wierszy każdego cytatu. Dotknięcie podglądu otwiera edytor,
a przycisk × usuwa cytat bez kasowania odpowiedzi.
Dostępność zależy od [wydania](release.md).

Status (2026-12-23, kod źródłowy). Po zwrocie sterowania agent może
[automatycznie wznowić pracę w przeglądarce](automation-tools.md#przejęcie-przeglądarki-przez-właściciela).
W razie blokady właściciel może [zresetować przeglądarkę](#resetowanie-przeglądarki-wątku) bez archiwizacji wątku. Dostępność zależy od [wydania](release.md).

Status (2026-12-23, kod źródłowy). Etykieta „Queued” obejmuje też czas oczekiwania na start po wysłaniu polecenia do workera.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-22, kod źródłowy). W [karcie pliku](#akcje-pliku) menu **File**
pozwala pobrać cały plik, również powyżej 2 MiB. **Save** pojawia się po zmianie
treści. PDF i inne dokumenty z karty lub załącznika można otworzyć na telefonie.
Na Androidzie potrzebna jest kompilacja z modułem `canopy-file-viewer`.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-21, kod źródłowy). Przy przewijaniu w górę telefon automatycznie
[doczytuje starsze wiadomości](#wyświetlanie-rozmowy-i-nawigacja).
Uzupełnia też odpowiedzi, gdy jedna długa tura zajmuje kilka stron wpisów.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-21, kod źródłowy). Podczas czytania rozmowy telefon może
[uzupełniać historię dwóch innych wątków](#synchronizacja-historii-wątków).
Otwarta rozmowa ma pierwszeństwo. Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-21, kod źródłowy). Karta [dostępu do pulpitu innego komputera](automation-tools.md#agent-desktop-na-innym-komputerze)
pokazuje nazwę komputera, czynność i zakres zgody właściciela wątku.
Zgoda dotyczy jednej czynności lub bieżącej tury.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-21, kod źródłowy). [Browser Preview](#podgląd-automatyzacji-i-limity-kont)
rozróżnia utratę ochrony wpisów po restarcie workera i blokadę zwrotu przez
pola prywatne. Dostępność zależy od [wydania](release.md).

Status (2026-12-21, kod źródłowy). W prywatnym czacie bot może [korzystać z pulpitu, przeglądarki lub urządzenia](#dostęp-bota-do-pulpitu-przeglądarki-i-urządzenia) bez tworzenia wątku. Pasek pokazuje komputer i bieżący cel. Dostępność zależy od [wydania](release.md).

Status (2026-12-20, kod źródłowy). Na iOS [pierwsza wiadomość](#przygotowanie-nowego-wątku) w nowym wątku
pozostaje widoczna poniżej nagłówka, dopóki rozmowa mieści się nad polem wiadomości.
Dostępność zależy od [wydania](release.md) aplikacji.

Status (2026-12-20, kod źródłowy). W prywatnym czacie bota
[pasek nad polem wiadomości](#podgląd-automatyzacji-i-limity-kont) pokazuje zadanie.
Dotknięcie rozwija obraz, który można powiększyć do pełnego ekranu.
Zadanie Desktop można zatrzymać bez otwierania podglądu ani wątku.
Dostępność zależy od [wydania](release.md) aplikacji, gatewaya i workera.

Status (2026-12-20, kod źródłowy). [Pasek celu](#cel-wątku) pozostaje dostępny
podczas pisania. Dotknięcie otwiera pływający panel nad klawiaturą, również po osiągnięciu celu.
Dostępność zależy od [wydania](release.md) aplikacji.

Status (2026-12-20, kod źródłowy). W oknach węższych niż 600 dp rozwijane menu
zajmują całą dostępną szerokość z odstępem 8 dp od obu krawędzi bezpiecznego
obszaru. Dotyczy to m.in. **Tasks**, **Switch tab**, akcji wątku i **Provider limits**.
Dostępność zależy od [wydania](release.md) aplikacji.

Status (2026-12-20, kod źródłowy). [Podgląd automatyzacji](#podgląd-automatyzacji-i-limity-kont)
używa oddzielnych połączeń i potwierdza odbiór klatek na telefonie.
Po powrocie do wątku może wznowić się pływające okno. W prywatnym czacie bota
wraca zwinięty pasek zadania. Limit wynosi 60 klatek/s na pełnym ekranie
i w powiększonym oknie oraz 10 klatek/s w miniaturze.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-20, kod źródłowy). Panele nad polem wiadomości w wątku wracają
już podczas chowania klawiatury. Na iOS powrót z Centrum sterowania przy schowanej
klawiaturze nie zwija paneli. Dostępność zależy od [wydania](release.md) aplikacji.

Status (2026-12-20, kod źródłowy). W [Settings → Memory → Habits](#pamięć-i-nawyki)
można włączyć okresowy przegląd wszystkich notatek i rozstrzygać sugestie
zmian. Osobna zgoda pozwala uwzględnić historię powiązanych wątków,
w tym odpowiedzi subagentów. Dostępność zależy od [wydania](release.md)
i wersji gatewaya.

Status (2026-12-20, kod źródłowy). W **Workspace and branch** zmiana workera
i wczytywanie danych Git zachowują położenie panelu. Listy gałęzi i worktree
korzystają z wirtualizacji. Dostępność zależy od [wydania](release.md).

Status (2026-12-20, kod źródłowy). [Not started by you](threads.md#not-started-by-you)
grupuje wątki według bota i wątku źródłowego. Potwierdzenie archiwizacji uwzględnia
samodzielne wątki uruchomione przez wątek główny. Dostępność zależy od [wydania](release.md).

Status (2026-12-20, kod źródłowy). W szczegółach wątku i nad polem wiadomości
widać również [aktywne zadania w tle](ui-api.md) ze starszych stron historii.
Dostępność zależy od [wydania](release.md) aplikacji i gatewaya.

Status (2026-12-20, kod źródłowy). W [prywatnym czacie z botem](bots.md#7-ui-czatu)
na iOS i Androidzie wysyłaną wiadomość widać od razu w rozmowie. Odpowiedź
prowadzi do pytania, a karta pliku pozwala otworzyć podgląd i zapisać albo
udostępnić plik. Aplikacja odświeża [szkic bota](bots.md#szkice-i-załączniki-w-rozmowie) po wysyłce z innego urządzenia.
[Publikacje w komunikatorach](bots.md#wspólna-rozmowa-i-adres-odpowiedzi)
korzystają z jednego nagłówka na serię wysyłek do tego samego miejsca.
Dostępność zależy od [wydania](release.md).

Separator pokazuje dzień, a po godzinie ciszy w tym samym dniu tylko godzinę
kolejnego wpisu.

Status (2026-12-20, kod źródłowy). Na iOS przy przewijaniu prywatnego czatu
do starszych wiadomości maskotka bota płynnie maleje i przesuwa się obok nazwy.
Po powrocie do najnowszych wiadomości powiększa się i wraca nad nazwę.
Nagłówek śledzi odległość od końca listy podczas przeciągania i przewijania
z rozpędu, także przy rozwiniętym polu pisania. Przejście obejmuje zakres
od 8 do 192 dp. Gdy przewijanie zatrzyma się w tym zakresie, nagłówek
przyjmuje bliższy z dwóch układów. Przy włączonym ograniczeniu ruchu
przełącza się bez animacji. Wysokość zarezerwowana nad listą wiadomości
pozostaje stała. Dostępność zależy od [wydania](release.md).

Wczytany szkic bota zachowuje typ załącznika. W prywatnym czacie z botem
plik bez towarzyszącego tekstu ma własne menu
**Message actions**. Przesunięcie karty w prawo albo **Reply** w menu cytuje
nazwę pliku. Menu można też otworzyć przytrzymaniem nazwy. Android zapisuje
plik w wybranym folderze, a iOS otwiera arkusz udostępniania.
[Rozróżnianie plików o tej samej nazwie](ui-api.md#szkice-i-załączniki-botów)

Status (2026-12-20, kod źródłowy). W prywatnym czacie można [zezwolić botowi na korzystanie z pulpitu wybranego komputera](#dostęp-bota-do-pulpitu-przeglądarki-i-urządzenia) przy jednym zadaniu lub zapamiętać zgodę. Osobno można [rozstrzygać prośby wątku o dostęp do pulpitu](bots.md#zgody-pytania-i-edycja). Dostępność zależy od [wydania](release.md).

Status (2026-12-20, kod źródłowy). Oś czasu pokazuje trwające
[kompaktowanie kontekstu](transcript.md#bieżące-okno-kontekstu) i jego wynik
w tym samym miejscu. Na wąskim ekranie aplikacja wyrównuje długość linii na
Androidzie, a na iOS ogranicza pozostawianie pojedynczych słów w ostatniej
linii. Dotyczy to też nagłówka rozwijanego podsumowania.
Dostępność zależy od [wydania](release.md).

Status (2026-12-20, kod źródłowy). Na iOS i Androidzie otwarta rozmowa ma pierwszeństwo
przed pobieraniem innych historii. Telefon grupuje odświeżenia tekstu i dzieli
pracę przy zapisie i odczycie dużych rozmów.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-17, kod źródłowy). Oś czasu oznacza [odpowiedzi na pytania agenta](ui-api.md#pytania-nad-kompozytorem)
również w trwającej turze. Dostępność zależy od [wydania](release.md).

Status (2026-12-17, kod źródłowy). [Panel bota](#panel-bota-i-historia-rutyn)
zbiera oczekujące pytania i zgody, zlecone wątki oraz rutyny. Przebiegi rutyny
mają własną historię poza czatem. Dostępność zależy od [wydania](release.md).

Status (2026-12-16, kod źródłowy). W [podglądzie Browser](#podgląd-automatyzacji-i-limity-kont)
na iOS i Androidzie można zamknąć wybraną kartę, także podczas przejęcia sterowania.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-16, kod źródłowy). iOS i Android obsługują zwijaną sekcję
[Not started by you](threads.md#not-started-by-you) na liście wątków.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-16, kod źródłowy). Na iOS i Androidzie kompozytor odpowiedzi na pytania obsługuje pliki oraz cytaty z pytania i wcześniejszych wiadomości.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-16, kod źródłowy). Jeśli bot nie może wznowić sesji po
decyzji właściciela, czat potwierdza jej zapis i prosi o nową wiadomość.
Dotyczy to także [podłączania konta przez OAuth](#podłączanie-konta-w-czacie-bota).
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-16, kod źródłowy). Podgląd modeli 3MF w WebView pokazuje
[tacki i profil druku](workspace.md#tacki-i-profil-druku-3mf) z projektu.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-16, kod źródłowy). W **Worker access → Agent Desktop** można włączyć
[Allow physical input](automation-tools.md#grant-workera-i-uprawnienia-tury) dla wybranego workera.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-15, kod źródłowy). W ustawieniach Agent Browser na telefonie
można włączyć **Show Chrome window** dla nowych sesji na pulpicie workera.
[Tryby przeglądarki](automation-tools.md#domyślne-ustawienia-sesji) · [Wydania](release.md)

Status (2026-12-15, kod źródłowy). Gdy sparowany telefon nie może połączyć się
z gatewayem, nadal można otworzyć ustawienia, [sprawdzić trasy i zmienić adres](#zmiana-adresu-gatewaya-na-telefonie).
Dostępność w nightly, beta i stable zależy od [wydania](release.md).

Status (2026-12-15, kod źródłowy). Właściciel może przejąć przeglądarkę
agenta z pytania w lokalnym wątku, prywatnego czatu bota albo ręcznie
z **Preview → Browser → Take control**. Po zwrocie agent może dalej
pracować w tej samej witrynie. Płatności wykonuje właściciel.
Dostępność w nightly, beta i stable zależy od [wydania](release.md).

Status (2026-12-16, kod źródłowy). W prywatnym czacie z lokalnym botem
**Bot details → Manage vault** pozwala dodawać i usuwać wpisy oraz cofać
dostęp botów. Właściciel może [sprawdzić historię użycia sejfu](#historia-użycia-sejfu)
i oddzielnie zezwolić na [logowanie](#logowanie-bota-z-sejfu) lub
[wypełnianie formularzy](#dane-do-rozliczeń-i-wysyłki). Wartości pól nie trafiają
do rozmowy. Zgoda na dostęp do Plausible pozwala botowi odczytać liczbę
odwiedzających i odsłon. Właściciel
płaci sam u sprzedawcy i może zgłosić płatność bez weryfikacji bankowej.
Dostępność w nightly, beta i stable zależy od [wydania](release.md).

Status (2026-12-15, kod źródłowy). W prywatnym czacie z botem można
[dokończyć podłączanie konta](#podłączanie-konta-w-czacie-bota) przez OAuth,
token lub nagłówki. Dostępność w nightly, beta i stable zależy od [wydania](release.md).

Status (2026-12-15, kod źródłowy). W [Automations](#automations) na sparowanym telefonie
można sprawdzić stan poszczególnych kroków i przejść do odpowiedzi agenta.
Przepływy można testować na danych z JSON i z projektu. Web, Desktop i aplikacja
mobilna współdzielą przepływy i scenariusze na tym samym gatewayu. Dostępność
w nightly, beta i stable zależy od [wydania](release.md).

Status (2026-12-14, kod źródłowy). W **App updates** i **Agent CLIs** na iOS i Androidzie
właściciel może aktualizować [Agent Browser, Agent Desktop i Agent Device](automation-tools.md#aktualizacje-narzędzi)
pojedynczo lub razem z pozostałymi CLI. Preview urządzeń sprawdza wersję wybraną na workerze.

Status gałęzi rozwojowej (2026-12-14). Na iOS i Androidzie prośby o dostęp do aplikacji
w tle na Macu i okien administratora na Windows zależą od trybu uprawnień tury.
Z telefonu można włączyć [pracę przy blokadzie](automation-tools.md#locked-use-na-macos)
dla wybranego Maca i śledzić jej status w wątku.

Status gałęzi rozwojowej (2026-12-14). Na sparowanym telefonie właściciel
może [tworzyć i edytować pule](#zarządzanie-pulami-na-telefonie) oraz skonfigurować
Tailscale raz dla wszystkich swoich pul, niezależnie od dostawcy. Kreator pozwala
wybrać sposób połączenia workera i zapisać wyłączoną pulę przed uzupełnieniem danych.
Właściciel może też skonfigurować automatyczne przygotowanie Boat, host Dockera,
limity, dostęp botów i agentów oraz połączenie SSH projektu.
Przy [przydziale workera](#workery-z-puli) domyślną opcją jest kopia workspace’u.
Kopia i klonowanie wymagają zgody na przekazanie projektu wybranej puli.
Zmiana rewizji puli z kreatora wymaga nowego podglądu. Przy zadaniach botów
i agentów telefon pokazuje źródło żądania, koszt wszystkich uruchomień
i limit zadania.
Opis dotyczy kodu źródłowego. Dostępność w wydaniach zależy od wersji
aplikacji, gatewaya i workera źródłowego.

Status gałęzi rozwojowej (2026-12-14). Po odpowiedzi na pytanie wątku bocznego
lub po jego wygaśnięciu aplikacja pomija [wycofane powiadomienie dla rodzica](agent-bus.md)
także w historii zapisanej na telefonie przez starszą wersję. Anulowane powiadomienie
nie zasłania już ostatniej aktywności pracującego wątku.

Status (2026-12-15, kod źródłowy). W [trybie głosowym](ui-api.md#tryb-głosowy)
na iOS i Androidzie przełącznik **Speaker** włącza głośnik telefonu podczas rozmowy
z Codexem. Wymaga nowego buildu aplikacji z modułem `CanopySpeakerphone`.
Rozmowę w wątku można zacząć w trakcie pracy Codexa, jeśli uprawnienia tury
są zgodne z ustawieniami wątku. Rozłączenie nie przerywa tej pracy.
[Oś wątku](timeline-folding.md) zachowuje kolejność transkrypcji i odpowiedzi
tekstowych agenta. Wypowiedzi pozostają widoczne po zwinięciu szczegółów pracy
i można do nich przejść z wyników wyszukiwania.
Aplikacja wygładza zmiany głośności między próbkami WebRTC. Animacja fal
mikrofonu i odpowiedzi Codexa działa w rytmie odświeżania ekranu. Po włączeniu
ograniczenia ruchu pozostają etykiety, czas rozmowy i statyczna poświata.
Na wąskim ekranie fala i czas rozmowy zajmują wiersz nad przyciskami.
**Mute** działa już podczas łączenia. Jeśli po otrzymaniu odpowiedzi WebRTC
wystąpi błąd, **Retry call** rozpoczyna nowe połączenie i zachowuje wyciszenie mikrofonu.
Aplikacja nie ponawia połączeń samoczynnie.

Status gałęzi rozwojowej (2026-12-13). Między paskiem akcji zakończonej tury
a kolejną wiadomością lub powiadomieniem na osi czasu jest 12 dp odstępu.
Nagłówek tury zajmuje miejsce tylko wtedy, gdy pokazuje datę, cel lub powód
rozpoczęcia tury.

Status gałęzi rozwojowej (2026-12-13). Gdy dostawca odrzuca żądanie ze względu
na zasady korzystania z usługi, telefon pokazuje **Work paused** przy turze
wskazanej przez gateway w `Thread.policyPausedTurnId`. Nad kompozytorem nadal
widać postęp niedokończonych zadań i aktywnych subagentów. Jeśli w kolejce
czekają raporty, przycisk z ich liczbą (np. **View 2 reports**) rozwija listę
nadawców i treść raportów. Tekst można zaznaczyć i skopiować.

**Review request** rozwija ostatnią własną wiadomość użytkownika do tej tury
włącznie. Uwzględnia wiadomości dostarczone przez **Steer**, pomija raporty
i wpisy systemowe, w tym zdarzenia watchdogów. W razie potrzeby aplikacja
doczytuje wcześniejszą historię. Podgląd nie zmienia szkicu
ani niczego nie wysyła. **Show details** odsłania szczegóły błędu. Aby wznowić
pracę, użytkownik wysyła nową wiadomość w kompozytorze, także gdy w kolejce
czekają raporty. Po wznowieniu przy odrzuconej turze zostaje przyczyna błędu
bez informacji o trwającej pauzie i bez przycisku ponowienia.

Status gałęzi rozwojowej (2026-12-13). Menu **Tools** (trzy kropki obok nazwy
Canopy na górze listy rozmów) otwiera dodatkowe narzędzia.
Zakładki Threads i Bots oraz ustawienia projektów i konektorów pozostają na swoich miejscach.
Opis dotyczy kodu źródłowego. Rozmowy głosowe wymagają nowego buildu z natywnym WebRTC.
Na obu platformach Canopy pyta o zgodę na przesyłanie dźwięku przed pierwszą rozmową.

- **Open decisions** zbiera [pytania i zgody](execution.md#kolejka-decyzji-właściciela)
  z wątków, wątków bocznych i prywatnych rozmów z botami. Można odpowiadać
  w kolejce lub przejść do rozmowy.
- **Open automations** otwiera [przepływy i zaplanowane zadania](#automations)
  na osobnym ekranie. Pozycja wymaga włączonego modułu Threads.
- **Open today’s plan** otwiera [plan dnia](threads.md#priorytety-na-dziś).
  Wybierz **Add to today** w menu wątku. W planie możesz zmieniać kolejność,
  oznaczać sprawy jako ukończone, przekładać je na jutro i ustawić dzienny cel.
  Aplikacja przechowuje plan lokalnie dla danego parowania i usuwa go po usunięciu
  parowania. Plan nie synchronizuje się między urządzeniami.
- **Search project messages** przejmuje frazę z wyszukiwarki wątków.
  Wybierz jeden projekt na bieżącym gatewayu i opcjonalnie dołącz archiwum.
  Dotknięcie wyniku otwiera wątek przy [pasującej wiadomości](threads.md#wyszukiwanie-wiadomości-w-projekcie).
  W rozmowie możesz też wybrać **Search thread → Project**.
- **Browse issues** i **Browse pull requests** pokazują zgłoszenia i PR-y
  z dostępnych źródeł. Ze szczegółów możesz przygotować nowy wątek przez
  **Start thread** lub **Review in thread**. W zgłoszeniu zobaczysz też
  [powiązane rozmowy i ich PR-y](threads.md#historia-pracy-przy-zgłoszeniu).
  Przy wyłączonym module Threads pozostają listy, bez akcji wątków.

W nowym i otwartym wątku Codexa oraz w prywatnym czacie z botem Codex
przycisk mikrofonu uruchamia [tryb głosowy](ui-api.md#tryb-głosowy).
Podczas pracy agenta mikrofon pojawia się obok **Stop**, gdy szkic jest pusty.
Przy wpisanej wiadomości to miejsce zajmują opcje wysłania jej do trwającej
tury lub dodania do kolejki.
Jeśli instancja obsługuje wybór głosu, najpierw otwiera się **Choose voice**.
W nowym wątku zacznij od pustego szkicu. Przed pierwszą rozmową dla danego parowania
**Voice conversations with Codex** wyjaśnia, dokąd trafia dźwięk i co pozostaje w historii.
**Agree and continue** pozwala przesyłać dźwięk do skonfigurowanej usługi głosowej Codexa.
Dopiero wtedy Canopy prosi o systemowy dostęp do mikrofonu, jeśli jest potrzebny.
**Cancel** zamyka okno bez rozpoczynania rozmowy. Zgodę można wycofać przez
**Settings → General → Device → Privacy → Codex voice conversations → Withdraw consent**.
Przy następnej próbie Canopy zapyta ponownie. Uprawnienie systemowe pozostaje bez zmian.
Przejście aplikacji w tło kończy połączenie.

Po połączeniu włącz **Speaker**, żeby słyszeć odpowiedzi przez wbudowany głośnik.
Wyłączenie przełącznika przywraca wyjście wybrane przez system, np. słuchawkę
telefonu lub podłączone słuchawki. **Mute** nadal steruje tylko mikrofonem.
Po zakończeniu rozmowy Canopy zwalnia głośnik. Każde nowe połączenie, także przez
**Retry call**, zaczyna się z domyślnym wyjściem dźwięku.

W ręcznym Preview przeglądarki, pulpitu lub urządzenia wybierz **More controls → Report a bug**,
oznacz fragmenty obrazu, zasłoń prywatne dane i dodaj notatkę. **Add to draft**
dołącza gotowy obraz do szkicu. Wysyłkę zatwierdzasz osobno. [Modele 3D](workspace.md#modele-3d)
można oglądać w plikach i z poziomu rozmowy, także z widokiem wskazanym przez agenta.

W prywatnym czacie przytrzymaj zapisaną odpowiedź bota i wybierz **Turn into routine**,
aby przygotować [prośbę o cykliczne zadanie](bots.md#rutyna-z-odpowiedzi-bota).
W generatorze maskotki **Add reference image** pozwala podać obraz jako wzór kształtu.

Status gałęzi rozwojowej (2026-12-13). W otwartym wątku kolejne linie szkicu
najpierw wypełniają miejsce po schowanym wierszu środowiska. Dopiero potem
kompozytor rośnie, a po osiągnięciu maksymalnej wysokości tekst przewija się
wewnątrz pola.

Status gałęzi rozwojowej (2026-12-13). Na iOS i Androidzie przyciski paska
kompozytora rozpoznają dotyk natywnie (`Pressable` z React Native Gesture Handler).
Wysyłanie, rozwinięcie menu **Steer / Queue**, wybór modelu i dodawanie załączników
nie wymagają przejęcia obsługi dotyku od pola tekstowego przez JavaScript.
Okrągły przycisk wysyłania ma obszar dotyku 48 × 48 dp przy średnicy 36 dp.
W przycisku **Steer / Queue** obie części przylegają do separatora, dzięki
czemu zostaje miejsce na etykietę obok ikony. Strzałka otwiera menu bez
wysyłania wiadomości. Przytrzymanie głównej akcji wybiera drugi sposób wysyłania.

Status gałęzi rozwojowej (2026-12-12). Podczas pracy wielu wątków telefon
łączy zmiany na liście rozmów i oddaje czas na obsługę dotyku między partiami
zdarzeń. Pytania, zgody i nowe wyniki omijają kolejkę odświeżania listy.

Status gałęzi rozwojowej (2026-12-12). [Mobile release](#wydania-mobilne-testflight-i-ota)
obsługuje bezpośrednie wywołanie przez bota publikującego Nightly. Ten sam mechanizm
pozwala ponowić publikację mobilną dla wskazanego wydania.

Status gałęzi rozwojowej (2026-12-12). W **Settings → App updates** administrator
może wybrać **Update now** przy lokalnym workerze, który czeka na zakończenie pracy.
[Aktualizacja workera z przerwaniem pracy](#kanały-i-uruchamianie-aktualizacji)

Status gałęzi rozwojowej (2026-12-12). Wybór modelu, projektu i workera otwiera
się przy przycisku i zachowuje klawiaturę oraz pozycję kursora w szkicu.
Tego samego przejścia używają m.in. filtry i akcje wątków, listy w zasobniku,
selektory ustawień, menu botów i grup, GitHub, karty plików i Preview.
Pełne formularze, szczegóły i potwierdzenia nadal mają osobne okna.

Status gałęzi rozwojowej (2026-12-12). Właściciel może w rozmowie na telefonie zatwierdzić
[sterowanie oknem administratora na Windows](automation-tools.md#sterowanie-oknem-administratora-na-windows).
Może wybrać jedno okno albo wszystkie aplikacje na czas tury lub wątku.
Monit UAC wymaga osobnego potwierdzenia na komputerze workera.

Status gałęzi rozwojowej (2026-12-12). Nagranie można odtworzyć i przewijać
po wykresie bezpośrednio w wiadomości. [Wybór i odtwarzanie plików](#wklejanie-i-upuszczanie)

Status gałęzi rozwojowej (2026-12-11). Sparowany telefon zachowuje poznane
adresy Tailscale laptopa na czas rozłączenia VPN. Po ponownym włączeniu tunelu
może połączyć się przez sieć komórkową także po zamknięciu procesu aplikacji.
[Warunki zapisu i odzyskania trasy](#tailscale-na-telefonie)

Status gałęzi rozwojowej (2026-12-12). W menu **Model and permissions**
nowego, otwartego i bocznego wątku przycisk obok wyszukiwarki odświeża modele
aktywnej instancji na bieżącym workerze. W ulubionych i podczas wyszukiwania
odświeża wszystkie instancje tego workera. Gdy worker jest offline, przycisk
jest nieaktywny.

Status gałęzi rozwojowej (2026-12-12). W **Settings → Providers** zakładka
**Models** instancji pokazuje listę modeli i przycisk **Refresh models** bez
pośredniego arkusza. Modele można wyszukać po nazwie lub identyfikatorze.
Dotknięcie wiersza otwiera ustawienia ulubionych i widoczności danego modelu.
Dla wybranego workera przycisk odświeża modele tej instancji, jeśli jest na nim włączona i worker jest online.
W zakresie **All workers** odpytuje wszystkie takie workery. Lista od razu
pokazuje zwrócone modele, także z niepełnej odpowiedzi. Przy błędzie szczegóły
wskazują workera. Katalogi workerów offline i ustawienia ulubionych, widoczności
oraz własnych modeli pozostają dostępne.

Status (2026-12-08, kod źródłowy). W czacie grupowym awatar bota jest wyrównany do dolnej krawędzi dymka po lewej stronie. [Grupy botów](pokoje-botow.md)

Status (2026-12-08, kod źródłowy). **Generate mascot** w formularzu bota pokazuje podgląd kształtu opisanego jednym promptem. **Use mascot** przenosi go do szkicu wyglądu. [Kreator i edycja wyglądu](bots-wizard.md)

Status (2026-12-07, kod źródłowy). **New thread**, przygotowanie i otwarty wątek
korzystają ze wspólnej obudowy kompozytora. **New thread** i otwarty wątek używają
tych samych kontrolek agenta oraz skrótów wstawiania podczas pisania.
Zasobnik otwartego wątku jest domkniętą kartą o szerokości obudowy kompozytora.
Przy zmianie między **Stop**, **Steer** i **Queue** pasek narzędzi zachowuje
miejsce na akcję, a sugestie otwierają się przy górnej krawędzi doku.
Pasek otwartego wątku ma zawsze jeden wiersz. Przy włączonym wskaźniku kontekstu
wspólna pigułka modelu pokazuje ikonę, a pełne nazwy zostają
w etykietach dostępności (2026-12-08).
Podczas pisania w zasobniku pozostaje tylko [pasek celu](#cel-wątku). Chip zadań w tle się zwija.
Projekt nowego wątku wybiera się w nagłówku, a **Workspace and branch** łączy
wybór workera, worktree i gałęzi. Dostępność wydań opisuje sekcja o kanałach.

Status gałęzi rozwojowej (2026-12-07). Web i Desktop przeniosły Projects, Connectors,
GitHub, MCP server i Agent environment (jako Skills) z Settings do osobnych widoków
szyny. Mobile zachowuje Settings → Projects, Settings → Connectors, Settings → GitHub
i Settings → Agent environment; opisy w tym dokumencie dotyczą tych sekcji.
[Trasy webu](ui-api.md)

Status (2026-12-06, kod źródłowy). Na iOS powrót na koniec wątku i prywatnego czatu z botem nie cofa pozycji przewijania ani nie ucina sprężystego odbicia przy stałym insecie kompozytora; `IOSChatScrollView` wysyła `contentOffset` wyłącznie przy pierwszym montażu, zmianie insetu podczas śledzenia końca albo zwężeniu insetu poza bieżącą pozycję.

Status (2026-12-06, kod źródłowy). Optymalizacja wydajności klienta mobilnego obejmuje pięć obszarów:
- **Renderowanie:** przewijanie wątku, pisanie w kompozytorze oraz strumieniowanie nie wywołują kaskadowych przerenderowań drzewa aplikacji ani poprzednich tur osi czasu; zamknięte arkusze i kontrolki bez stanu ładowania nie utrzymują zbędnych subskrypcji.
- **Sieć i RPC:** strumień `WatchComposerDrafts` wysyła stan początkowy i identyfikator urządzenia (eliminując powtarzane 40-sekundowe wznowienia i echa własnych zapisów), zapytania startowe o możliwości serwera i katalog modeli są współdzielone i ograniczane, a przejścia przez stan `inactive` na iOS nie zrywają aktywnych strumieni.
- **Dysk i parsowanie:** pamięci podręczne obrazów, wątków i botów utrzymują indeks w pamięci bez pełnego skanowania katalogu przy przewijaniu, serializacja szkiców i metadanych jest odroczona i asynchroniczna, zwinięte narzędzia nie budują zawartości do czasu rozwinięcia, a strumieniowany Markdown parsuje przyrostowo tylko ostatnie bloki.
- **Animacje, gesty i wirtualizacja:** połysk statusu używa 3 współśrodkowych pasm zamiast 24 wycinków, maskotki aktualizują tylko zmienione grupy SVG i ograniczają oddech w spoczynku, panele zakotwiczone mierzą pozycję zdarzeniowo zamiast w każdej klatce, gesty arkuszy i archiwizacji działają na wątku UI (RNGH), rozmycie nagłówka na Androidzie obejmuje wyłącznie przewijaną rozmowę (bez kompozytora), a listy mają ograniczone okna wirtualizacji.
- **Moduły natywne Androida:** `CanopyPasteView` zwalnia globalny nasłuch układu po podpięciu pola tekstowego, `CanopyPinnedFetchModule` używa blokady odczytu/zapisu (`ReentrantReadWriteLock`) zamiast pojedynczego monitora przy emisji zdarzeń strumienia, a `CanopyMediaStreamModule` zamyka serwery asynchronicznie i czyta nagłówki buforowo.
  Lista kontrolna do przeglądania przyszłych zmian w `apps/mobile`: [przegląd zmian mobilnych](mobile-review.md).

Status (2026-12-06, kod źródłowy). Stosy nawigacji w aplikacji mobilnej przekazują jawny `statusBarStyle` zgodny z motywem aplikacji (w tym podczas ekranu ładowania), a na iOS natywny styl okna (`Appearance.setColorScheme`) podąża za zapisanym wyborem schematu kolorów, więc ikony i godzina w pasku stanu pozostają czytelne w ciemnym i jasnym motywie niezależnie od motywu systemu.

Status (2026-12-06, kod źródłowy). Dotknięcie wzmianki o wątku w wysłanej
wiadomości otwiera wskazany wątek. Systemowy powrót prowadzi do poprzedniego widoku.

Status (2026-12-06, kod źródłowy). W otwartym wątku pomiar kompozytora uruchamia się
przy zmianach rozmiaru treści, animacji pola lub zmianie miejsca nad klawiaturą.
Nieruchomy kompozytor nie jest mierzony w każdej klatce.

Status (2026-12-06, kod źródłowy). Na iOS w wątku, prywatnym czacie i grupie botów
można przeciągnąć klawiaturę w dół od strony wiadomości i cofnąć gest. Pole i przycisk
wysyłania podążają za klawiaturą również przy wielowierszowym szkicu. Skrócenie
szkicu w trakcie pisania oddaje miejsce wiadomościom. Gdy po otwarciu klawiatury
zostaje mało miejsca, pole w grupie botów zmniejsza wysokość do jednego wiersza,
a tekst przewija się wewnątrz.

Status (2026-12-06, kod źródłowy). Prywatny czat i grupa botów pokazują nad polem wiadomości ten sam status co web i Desktop. **Waiting for a thread result** jest widoczne także po odpowiedzi bota, gdy wątek nadal pracuje. W prywatnym czacie [zadania Desktop](#podgląd-automatyzacji-i-limity-kont) mają własny status. [Czat prywatny](bots.md#aktywność-w-rozmowie-z-botem) · [Grupy](pokoje-botow.md#kiedy-boty-pracują)

Status (2026-12-06, kod źródłowy). **Working…**, **Typing…**, **Reading messages…** i inne statusy pracy bota mają ruchomy połysk. Dotyczy to też **Waiting for a thread result**, kiedy trwa zlecona praca. Statusy wymagające odpowiedzi użytkownika lub czekające na workera albo kolejkę mają statyczny tekst. Shimmer i odsłanianie treści używają Reanimated na wątku UI i respektują systemowe ograniczenie ruchu.

Status (2026-12-06, kod źródłowy). Podświetlenie po naciśnięciu okrągłych przycisków
w nagłówku wątku oraz rozmów z botami i grupami mieści się w okręgu.

Status (2026-12-06, kod źródłowy). W mobilnym czacie z botem nazwy załączników w treści własnej wiadomości używają koloru tekstu dymka w jasnym i ciemnym motywie. Blok kodu we własnej wiadomości zachowuje wcięcia i odstępy. Długie wiersze można przewijać w poziomie albo zawijać zgodnie z ustawieniem **Wrap code blocks**.

Status (2026-12-06, kod źródłowy). W prywatnym czacie z botem kolejne linie odpowiedzi pojawiają się w całości, tak jak w wątku. Nowe bloki Markdown, elementy list i wiersze tabel płynnie pojawiają się w dymku. Koniec odpowiedzi odsłania także ostatnią linię bez znaku nowej linii. W wątku i czacie z botem tekst pojawia się bez kursora. Dymek bota pojawia się wraz z pierwszą widoczną treścią.

Status (2026-12-06, kod źródłowy). Nagłówek wątku pozostaje nad przewijaną rozmową. Na Androidzie tytuł ze znakiem projektu znajduje się obok przycisku powrotu, a na iOS na środku. Na telefonie cała pigułka, od znaku projektu po strzałkę, otwiera listę kart przestrzeni roboczej i podświetla się przy wskazaniu lub naciśnięciu. Menu pod przyciskiem z trzema kropkami zawiera szczegóły wątku, pliki, podgląd, wyszukiwanie i dostępne działania. Otwarcie menu i zamknięcie go dotknięciem poza panelem zachowuje klawiaturę i pozycję kursora w szkicu. Lista działań przewija się, gdy brakuje miejsca.

Status (2026-12-06, kod źródłowy). W wątku i w prywatnym czacie z botem przesunięcie rozmowy w lewo odsłania godziny przy widocznych wiadomościach. Dymki przesuwają się przez boczny margines aż do krawędzi rozmowy. Po puszczeniu godziny znikają. Przesunięcie wiadomości tekstowej w prawo dodaje jej cytat do szkicu odpowiedzi i otwiera klawiaturę. [Czas wiadomości w wątku](timeline-folding.md)

Status (2026-12-06, kod źródłowy). W rozmowie z botem i w kompozytorach wątków menu
załączników rozwija się z przycisku w oknie rozmowy. Otwarcie menu i zamknięcie go
dotknięciem poza opcjami zachowują klawiaturę i pozycję kursora. Przy ograniczonym
ruchu menu pojawia się od razu.

Status (2026-12-06, kod źródłowy). Nagłówek grupy pokazuje jej nazwę i maskotki uczestników. Na Androidzie kapsułka jest obok przycisku nawigacji, a na iOS na środku nagłówka. Wiadomości przewijają się pod nagłówkiem tak jak w prywatnym czacie. Dotknięcie nazwy lub maskotek otwiera pełny skład grupy i jej ustawienia. Skład można sprawdzić również bez połączenia, jeśli rozmowa jest już otwarta.

Status (2026-12-06, kod źródłowy). W wątkach, prywatnych rozmowach z botem i grupach na iOS i Androidzie 12 lub nowszym przewijane wiadomości rozmywają się coraz mocniej ku górnej krawędzi nagłówka. Na iOS rozmycie jest delikatne przy pasku stanu i stopniowo słabnie w kierunku dolnej krawędzi nagłówka, także po powrocie do aplikacji z tła lub centrum sterowania. Kolory zdjęć i dymków są widoczne pod paskiem stanu. Przy włączonej redukcji przezroczystości nagłówek używa tła systemowego. Efekt wymaga nowego buildu natywnego na obu platformach. Na starszym Androidzie tło nagłówka przechodzi płynnie w kolor rozmowy. W prywatnym czacie na Androidzie maskotka i nazwa bota są w jednej kapsułce obok przycisku nawigacji. Na iOS maskotka jest wyśrodkowana nad nazwą. Dotknięcie maskotki lub nazwy otwiera profil na obu platformach.

Status (2026-12-06, kod źródłowy). W prywatnym czacie z botem można przejść przez zestaw pytań w jednej karcie. W pytaniu wielokrotnego wyboru można zaznaczyć kilka opcji, a ponowne dotknięcie odznacza opcję. Można też wpisać własną odpowiedź, pominąć pytanie lub wrócić do poprzedniego przed wysłaniem zestawu. [Pytania bota](bots.md#zgody-pytania-i-edycja)

Status (2026-12-06, kod źródłowy). Na iOS i Androidzie lista **Bots** obejmuje prywatne rozmowy i grupy botów sparowanego gatewaya. Przy aktywnej grupie menu z trzema kropkami udostępnia edycję i archiwizację, jeśli obsługuje je gateway. Po archiwizacji historię można otworzyć w **Archived chats**. W grupie widać autora każdej wiadomości i bieżącą czynność każdego pracującego bota. Awatar autora jest wyśrodkowany w pionie względem dymka, a data wysłania znajduje się pod wiadomością. Właściciel może zbierać niezależne opinie, zamawiać syntezy, prowadzić konsultacje i udostępniać materiały. [Grupy botów](pokoje-botow.md)

Status (2026-12-05, kod źródłowy). Edycja bota korzysta z tej samej palety co tworzenie. W obu formularzach maskotka kołysze się w spoczynku, a jej kontur płynnie przechodzi w wybrany kształt. Przycisk zapisu jest widoczny podczas przewijania. W czacie bota tekst, spinacz i przycisk wysyłania mieszczą się w jednym wierszu nad klawiaturą.

Status (2026-12-05, kod źródłowy). Ekran tworzenia bota pokazuje podgląd maskotki, pole nazwy i paletę. Przy skonfigurowanym workerze z dostępnym modelem wystarczy podać nazwę. Dotknięcie nazwy lub awatara w rozmowie otwiera profil. W nim można edytować bota i sprawdzać jego rutyny.

Status (2026-12-05, kod źródłowy). Nightly wyłącznie mobilne trafia do Expo
bez pakowania Desktopu, po przejściu Push CI i rezerwacji tagu.
[Wydania mobilne](#wydania-mobilne-testflight-i-ota)

Status (2026-12-05, kod źródłowy). Wczytanie limitów dostawców po otwarciu
listy wątków działa także w Hermes bez `Array.prototype.toSorted`. Skrót
pokazuje najniższy limit, gdy dostawca zgłasza wyłącznie limity dla osobnych
pul, a szczegóły zachowują kolejność według nazwy.

Status (2026-12-04, kod źródłowy). Skróty w stopce mają równe odstępy. Licznik
workerów znajduje się za ostatnim skrótem. Limity dostawców i stan połączenia
pozostają przy krawędzi stopki i w razie potrzeby przechodzą do drugiego wiersza.

Status (2026-12-04, kod źródłowy). Ekran **Activity** pokazuje statystyki za
ostatnie 365 dni UTC i mozaikę dziennych tur w dwóch pasach. Rozmiary glifów
skrótów w stopce uwzględniają obrys i gęstość kreski.
[Statystyki aktywności](#statystyki-aktywności)

Status (2026-12-04, kod źródłowy). W kompozytorze nowego wątku można przełączyć
gałąź checkoutu projektu lub wybranego worktree przed wysłaniem wiadomości.

Status (2026-12-04, kod źródłowy). Komunikat oczekiwania znika od razu przy
zamknięciu Preview, dzięki czemu na iOS nie odsłania białego tła okna.

Status (2026-12-04, kod źródłowy). Nagłówki konsultacji doradcy i poszczególnych
wpisów narzędzi używają tej samej skali co nagłówki grup narzędzi i rozumowania.
Wpisy rozwijane dotykiem mają obszar dotyku o wysokości co najmniej 44 dp.
Na wąskich ekranach licznik czasu prośby mieści się w kolumnie jej tytułu.

Status (2026-12-03, kod źródłowy). Ostrzeżenie o limicie mieści się w jednym
wierszu panelu nad edytorem wątku. Pokazuje informację o rozliczeniu albo
najbardziej wykorzystany limit, a licznik wskazuje pozostałe ostrzeżenia.
Dotknięcie wiersza otwiera pełne odczyty instancji na workerze wątku.

Status (2026-12-03, kod źródłowy). Nagłówki **Thinking** i **Thought** mają
ten sam rozmiar tekstu i ikon oraz tę samą wysokość tła co grupy narzędzi.
Obszar dotyku ma co najmniej 44 dp.

Status (2026-12-03, kod źródłowy). Dzienny ping użycia jest domyślnie włączony
w nowej instalacji i używa stałego nagłówka User-Agent. Aktualizacja zachowuje
dotychczasowe ustawienie.
[Dzienny ping użycia](#dzienny-ping-użycia)

Status (2026-12-03, kod źródłowy). Limit wymiany kodu parowania liczy próby osobno dla adresu
klienta, pod wspólnym sufitem procesu. [Parowanie](#parowanie-i-granica-uprawnień)

Status (2026-12-03, kod źródłowy). Porcje strumienia z przypiętego transportu są dekodowane
z base64 przez `Uint8Array.fromBase64` albo blokowo, bez pętli po łańcuchu `atob`.
[Transport](#transport-czy-react-native-obsługuje-grpc)

Status (2026-12-03, kod źródłowy). Po odmowie **Steer** panel kolejki
pokazuje, że wiadomość czeka. Różnicę szybkości wyjaśnia tekst pod wiadomością.

Status (2026-12-03, kod źródłowy). Panel **Provider limits** pokazuje jeden
pasek Antigravity z najniższym pozostałym limitem zgłoszonym przez workery.

Status (2026-12-02, kod źródłowy). W ustawieniach doradcy można wybrać poziom
rozumowania dostępny dla jego modelu. Poziom można zapisać dla nowych wątków,
projektu lub jednego wątku. [Doradca wątku](threads.md#doradca-wątku)

Status (2026-12-02, kod źródłowy). Propozycja pluginu w wątku lub prywatnym czacie bota wskazuje, że przegląd pakietu jest dostępny w web i Desktop. [Plugins](plugins.md#plugin-na-prośbę-użytkownika)

Status (2026-12-02, kod źródłowy). W rozmowie dolna krawędź kompozytora podąża za klawiaturą.
Obszar dotyku przycisku wysyłania przesuwa się razem z nim, także podczas animacji klawiatury.

Status (2026-12-01, kod źródłowy). Preview zachowuje obraz przy uzupełnianiu danych
karty Browser i podczas ładowania następnej klatki na telefonie.

Status (2026-12-01, kod źródłowy). Maskotki na liście botów i w rozmowie
korzystają z tej samej animacji co w webie i desktopie. W trakcie pracy
maskotka zwija się w trzy pulsujące sylwetki bota. Przy pisaniu kiwa głową,
podczas oczekiwania spogląda w dół, po zakończeniu tury podskakuje,
a po błędzie opuszcza głowę. W spoczynku oddycha, rozgląda się i mruga.
Przełącznik **Animated mascots** w **Settings → Appearance → Interface**
zapisuje wybór na tym urządzeniu. Systemowe ograniczenie ruchu oraz awatary
mniejsze niż 24 dp zawsze korzystają ze statycznego rysunku. Dotknięcie maskotki
w podglądzie tworzonego lub edytowanego bota wywołuje krótki podskok.

Status (2026-12-01, kod źródłowy). Zmiana zestawu obserwowanych wątków aktualizuje strumień
kursorów. Oś czasu subskrybuje metadane wątków, do których odsyłają jej wiersze.
Katalog botów powiadamia osobno swoje listy i widoki poszczególnych botów.

Status (2026-12-01, kod źródłowy). W panelu **Bot details** właściciel wybiera **Summarize conversation**.
Po potwierdzeniu bot podsumowuje prywatną rozmowę. Nowa sesja zaczyna się
od zapisanego podsumowania. Dopiero wtedy znikają objęte nim wiadomości.
Przy błędzie **Retry** ponawia tę samą operację. Telefon po otrzymaniu listy botów
z nowym identyfikatorem sesji usuwa starszy czat i jego zapisane wymiany z pamięci podręcznej.

Status (2026-12-20, kod źródłowy). Na iOS i Androidzie przychodzące wiadomości
ze Slacka, Telegrama i Discorda pokazują autora i początek treści.
Kolejne potwierdzone publikacje bota na tym samym koncie, w tym samym kanale
lub rozmowie prywatnej i wątku mają wspólną datę w nagłówku. Wiersz każdej
publikacji pokazuje godzinę wysłania niezależnie od gestu odsłaniania godzin
w rozmowie. Dotknięcie rozwija szczegóły kanału, całą wiadomość i załączniki.
Kolejne dotknięcie **Allowed by rule** odsłania odnośnik do reguły.
Po przewinięciu i powrocie do wiadomości jej stan rozwinięcia jest zachowany.
Przytrzymanie nagłówka otwiera akcje wiadomości. Na wąskim ekranie zwykła
odpowiedź bota może wykorzystać całą szerokość kolumny. W rozmowie między
botami awatar pojawia się przy ostatniej wiadomości w serii danego nadawcy.
[Wspólna rozmowa bota](bots.md#wspólna-rozmowa-i-adres-odpowiedzi)

Status (2026-12-01, gałąź migracji). Sparowany telefon po połączeniu ze zmigrowanym serwerem pokazuje pełnoekranową informację o SQLite. Wybór **Accept and continue** zapisuje decyzję na tym serwerze i odblokowuje również pozostałe urządzenia właściciela. [Migracja serwera](deploy.md#zabezpieczenie-bazy-po-migracji-serwera)

Status (2026-11-30). Podgląd importu na sparowanym telefonie pozwala dodać projekty T3 Code z własnego workera, również puste, a następnie wybrać rozmowy i ustawienia. [Import](import.md#t3-code)

Status (2026-11-30). Wybór roli nowego wątku i sugestie `@` korzystają ze wspólnego
katalogu projektu na wszystkich jego workerach. [Role projektu](agent-bus.md#role-projektu)

Status (2026-11-30). **New thread** pamięta wybrany projekt na sparowanym urządzeniu
i zachowuje projekt oraz workspace podczas odświeżania listy wątków. Ostatni odczyt
Git pokazuje checkout i gałąź od razu przy kolejnym otwarciu.

Status (2026-11-29). W nowym wątku, wątku bocznym i podczas rozmowy kontrolki
kompozytora zawijają się do kolejnego wiersza. Dotknięcie poziomu rozumowania
rozwija przycisk w panel z suwakiem dla wybranego modelu.

Status (2026-11-29). W **Settings → Threads → Archiving** można włączyć
archiwizację bezczynnych wątków i zapisać liczbę dni. Gateway stosuje
to ustawienie konta także bez otwartej aplikacji.
[Okres bezczynności](threads.md#automatyczna-archiwizacja-po-okresie-bezczynności)

Status (2026-12-01). W **New thread** i w szczegółach wątku można wybrać
doradcę oraz niezależnie włączyć przegląd planów i zmian albo końcowych odpowiedzi.
Historia rozróżnia brak uwag, drobny problem, istotną uwagę i problem blokujący. W **Settings → Threads → New threads**
karta **Advisor** pozwala przypisać te ustawienia wszystkim projektom lub zaznaczyć projekty z listy.
Własny model lub **Off** w ustawieniach projektu ma pierwszeństwo. Rozwinięcie
konsultacji w historii pokazuje pytanie lub przedmiot przeglądu oraz odpowiedź. [Doradca wątku](threads.md#doradca-wątku)

Status (2026-11-29). W **Bot settings → Permissions → Project access** właściciel
może wybrać projekty dostępne dla konkretnego bota.
[Dostęp botów do projektów](bots.md#dostęp-do-projektów)

Status (2026-11-29). W czatach botów i wątkach wysłana wiadomość pokazuje
komentarz użytkownika tuż po znaczniku cytatu. Dotknięcie znacznika otwiera
pełny podgląd cytatu.

Status (2026-11-29). Dotknięcie wątku rozpoczyna nawigację także wtedy, gdy
historia wymaga odczytu z dysku. Po powrocie do listy klient rozlicza i zapisuje
opuszczony widok w czasie bezczynności. Wiersz przygotowuje menu akcji przy
jego pierwszym otwarciu.

Status (2026-11-29). Po włączeniu ról w projekcie kompozytor wątku podpowiada je pod `@`. Domyślnie `@` wyszukuje pliki. [Role projektu](agent-bus.md#role-projektu)

Status (2026-11-29). Na telefonie w poziomie i na tablecie zwijanie i rozwijanie
sidebara przesuwa listę i rozmowę razem. Podczas przeciągania uchwytu pionowa linia
wskazuje nową szerokość. Obie kolumny dopasowują treść po puszczeniu uchwytu.

Status (2026-11-29). W **Settings → Providers → Add** gotowe polecenia ACP mają logotypy. **Use installed command** używa programu z workera. **Install on worker** sprawdza dokładny wpis wybranego agenta, pokazuje wersję i po instalacji wypełnia formularz przypisany do tego workera. Logotyp i nazwa profilu wracają przy wyborze modelu. **Agent CLI updates** w **App updates → Status** oraz **Workers → Agent CLIs** pozwala sprawdzić i zaktualizować wskazane instalacje. [CLI dostawców](provider-cli.md)

Status (2026-11-29). W **Agent tools** można odczytać urządzenia workera i udostępnić je wybranym projektom. Ręczny Preview potrafi wybrać urządzenie z innego workera tego samego gatewaya. [Urządzenia innego workera](automation-tools.md#urządzenia-innego-workera)

Status (2026-11-28). W **Settings → Providers** akcja **Add** umożliwia dodanie profilu **ACP agent**. Wybór OpenCode lub innego gotowego polecenia wypełnia program i argumenty. Każdy argument ma osobne pole. Własny program można przypisać do wybranych własnych workerów, a wersję z rejestru zainstalować na konkretnym workerze. W wątku tego profilu dostępne są **Ask first** i **Full access**. [Profile ACP](configured-acp.md)

Status (2026-11-28). Arkusz **Answer questions** przyjmuje również odpowiedzi
na natywne pytania asynchroniczne Codexa. Wybór opcji lub własny tekst trafia
do wątku po zatwierdzeniu formularza.

Status (2026-11-28). W wątku z obsługą zmiany dostawcy selektor modeli
pozwala wybrać inną instancję na tym samym workerze. Po limicie użycia
akcja **Continue with…** pozwala kontynuować przerwaną turę na innym koncie.

Status (2026-11-28). W wątku na Androidzie ostatnia wiadomość podąża za kompozytorem
podczas otwierania i chowania klawiatury. Oba widoki korzystają z bieżącej wysokości klawiatury.

Status (2026-11-28). Czat bota pobiera starszą stronę, gdy na ekranie widać
granicę wczytanych wiadomości, także wewnątrz zwiniętej grupy zdarzeń.
Dzięki temu przewinięcie do wiadomości sprzed ostatniej strony nie wymaga
przejścia przez całą historię zgód „Allowed by rule”.

Status (2026-11-28). W rozmowach z botami pod zapisaną wiadomością widać datę
i godzinę wysłania, jeżeli są dostępne. Godzina uwzględnia ustawienie **Time format**.

Status (2026-11-28). Wskaźnik kontekstu w kompozytorze ma nowy tryb **Percentage**.
W trybach **Text** i **Percentage** zmieniające się cyfry pojawiają się z animacją.

Status (2026-11-28). Aktywne, uśpione i zarchiwizowane wątki przewijają się
razem. Przy krótkiej liście zwinięta sekcja **Archived** pozostaje nad stopką
również podczas chowania i odsłaniania nazwy Canopy.

Status (2026-11-28). Zdjęcia HEIC i HEIF w wiadomościach i szkicach otwierają się
w przeglądarce obrazów, także gdy gateway zapisał je wcześniej jako zwykłe pliki.

Status (2026-11-28). Pod odpowiedzią agenta przycisk propozycji kontynuacji ma
obramowanie o minimalnej wysokości 32 dp, domyślny tekst 14 dp i pole dotyku
co najmniej 48 × 48 dp. Długie etykiety zawijają się także po powiększeniu tekstu.
Po wysłaniu propozycja pozostaje widoczna w tym samym rozmiarze.

Status (2026-11-28). Settings → GitHub pozwala nadać projektom i botom dostęp do wybranego repozytorium. Dodawanie GitHuba w Connectors otwiera tę sekcję.

Status (2026-11-28). Gdy pierwszą turę wątku rozpoczyna inny wątek lub bot,
jego zadanie albo wiadomość zajmuje na telefonie dwa wiersze, tak jak steer
od agenta. Nazwa nadawcy otwiera wątek lub czat bota. Dotknięcie podglądu
albo strzałki rozwija treść, dane nadawcy, załączniki i akcje wiadomości.
Wejście pierwszej tury pokazuje wtedy „Task” albo „Message” i liczbę kroków
między agentami, a steer pokazuje stan dostarczenia.
Podczas wysyłania i po przyjęciu przez dostawcę stan jest widoczny także w zwiniętym
wierszu. Panel i strzałka używają ruchu sekcji osi czasu, a przy ograniczeniu ruchu
przełączają się od razu.

Status (2026-11-28). Na iOS i Androidzie sekcje ustawień z kilkoma tematami mają
przełącznik zakładek o tej samej wysokości co Threads/Bots. Każda zakładka ma
minimum 32 dp wysokości i rośnie wraz z tekstem. Na wąskim ekranie zakładki
przechodzą do kolejnych wierszy. W **Settings → Threads** domyślnie otwiera się
**New threads**. **Thread list** zawiera ustawienia paska bocznego i potwierdzeń,
**Conversation** grupuje ustawienia rozmowy, **Sandbox and subagents** zawiera
profile sandboxa i uprawnienia subagentów, a **Archiving** obejmuje archiwizację i retencję.
Wyszukanie pełnej nazwy zakładki otwiera ją także wtedy, gdy ta sama fraza
występuje w opisie ustawienia na innej zakładce.

Status (2026-11-28). Wiersze projektów oraz wyboru workera i źródła mają minimum
48 dp wysokości i rosną wraz z tekstem. Wiersze ustawień mieszczą przełącznik obok opisu.
Pola wyboru w wierszach ustawień dopasowują szerokość do wartości i przechodzą
pod opis, kiedy brakuje miejsca. Obramowanie ma minimum 32 dp wysokości,
tekst domyślnie 14 dp, a pole dotyku co najmniej 48 × 48 dp.
Ekran parowania pokazuje ikonę i nazwę aplikacji w jednym wierszu.
W App updates przycisk „Check for updates” pozostaje w nagłówku „Canopy versions”.
„Update Canopy” i „Retry failed” pojawiają się przy podsumowaniu aktualizacji. Gdy brakuje
szerokości, przycisk przechodzi pod podsumowanie.
Akcje na ekranach ustawień korzystają z tego samego rozmiaru co pola wyboru.
W rozwiniętej karcie workera import wątków i sprawdzanie aktualizacji są obok siebie
w sekcji Agent CLIs. Przy dłuższym tekście akcje przechodzą do kolejnego wiersza.

Status (2026-11-26): Skills w Agent environment obsługuje interaktywne instalatory na workerze i przegląd wykrytego skilla.

Status (2026-11-25): Code w pull requestach używa kompaktowych wierszy. Tryb Automatic
w ustawieniu Wrap diffs zawija kod w układzie Stacked. [Mobilny widok PR](github.md#8-mobile-ten-sam-zakres)

Status (2026-11-25). Ustawienia powiadomień telefonu mają własną sekcję Notifications.
Threads zawiera ustawienia listy i potwierdzenia. App updates skupia aktualizacje Canopy
na telefonie, gatewayu, workerach i połączonych komputerach. Dostępność w kanałach określa
[promocja wydań](release.md).

Aktualizacja (2026-11-25). Desktop Preview pokazuje animowany kursor agenta przy
akcjach w obserwowanym oknie. [Kursor agenta](automation-tools.md#kursor-agenta)

Status (2026-11-25). Pełnoekranowy Preview ma dolny pasek nawigacji, menu wyboru
źródła oraz edycję adresu i tekstu na żądanie. Obraz obsługuje lokalne gesty dwoma
palcami, a Inspect preview / Control app przełącza działanie jednego palca.
Preview i jego menu obracają się zgodnie z orientacją systemu.

Status (2026-11-25): filmy publikowane przez agenta pojawiają się pod odpowiedzią
po zakończeniu tury. Filmy agenta i zwykłe załączniki otwierają wspólny odtwarzacz
z kontrolkami Canopy. Nowe karty visuals również pojawiają się po zakończeniu tury.

Status (2026-11-26): Working, Snoozed i wątki boczne reagują bez animowania wysokości
treści klatka po klatce. Working i Snoozed zapamiętują rozwinięcie po zmianie zakładki
i ponownym uruchomieniu aplikacji. [Sekcje wątków](threads.md#usypianie)

Status (2026-11-26): na iOS ręczne przełączenie sekcji osi czasu koryguje pozycję
dotkniętego nagłówka w tej samej transakcji Fabric co zmiana wysokości.
[Kotwiczenie osi czasu](timeline-folding.md#pozycja-przy-ręcznym-przełączaniu)

Status (2026-11-25): na liście Bots akcja „Create bot” ma widoczną etykietę i ikonę
plusa po prawej stronie wyszukiwarki, w tym samym miejscu co „New thread” w Threads.
Dostępność w kanałach określa [promocja wydań](release.md).

Status (2026-11-25): ustawienia Threads i szczegóły projektu pozwalają sterować
automatycznymi powiadomieniami agenta o powiązanych pull requestach.

Status (2026-11-24): pasek boczny Threads używa skali typografii i znaków projektów z web/desktop.
Nagłówki Working i Snoozed mają liczniki, linie oraz wspólne rozwijanie i zwijanie.
Uśpione wątki mają przygaszone tytuły i znaki projektów. Przełącznik Threads/Bots pokazuje
liczby pracujących wątków i botów, a pasek wyszukiwania udostępnia Add project.

Status (2026-11-24): w prywatnym czacie długie przytrzymanie zapisanej odpowiedzi bota
otwiera menu z reakcjami emoji. Dotknięcie reakcji w menu dodaje ją lub usuwa.
Własną reakcję można też usunąć pod wiadomością. Pod wiadomościami użytkownika
telefon pokazuje reakcje bota.

Status (2026-11-24): iOS pokazuje licznik na ikonie przy włączonych powiadomieniach
systemowych i odświeża go z push w nowym buildzie. Android korzysta z oznaczeń
launchera dla dostarczonych alertów. [Licznik na ikonie](notifications.md#licznik-na-ikonie)

Status (2026-11-24): systemowe powiadomienia o wynikach wątków znikają z iOS i Androida
po zsynchronizowaniu odczytu. Zgody i pytania znikają po rozstrzygnięciu lub wygaśnięciu.

Status (2026-11-24): powiadomienie po aktualizacji pokazuje numer wersji i akcję
„View changes” pod treścią ekranu.

Status (2026-11-24): szczegóły projektu pozwalają wybrać, wykadrować i usunąć zdjęcie
projektu w natywnym kliencie iOS i Android.

Status (2026-11-28): zakładka **Logins and secrets** w szczegółach projektu działa także przy
pustej liście. W każdej grupie wpisy są posortowane według nazwy. Grupa Logins pozwala dodawać,
edytować i usuwać loginy projektu. Arkusz wątku pozwala zezwolić na login w trybie Ask each time albo odmówić.

Status (2026-11-24): szczegóły projektu mają grupę Secrets do dodawania, podmiany
i usuwania sekretów projektu. Wartości nie da się odczytać. Szczegóły wątku oznaczają
przydział sekretu projektu i cofają go tylko w tym wątku.

Status (2026-11-24): szkic nowego wątku zachowuje treść po zmianie projektu lub
workera oraz po opuszczeniu kompozytora.

Status (2026-11-24): Agent environment ma cztery zakładki i kompaktowe wiersze biblioteki.
Każda zakładka zachowuje pozycję przewinięcia podczas korzystania z ustawień.

Aktualizacja (2026-11-24): instrukcje parowania telefonu i wyboru relaya uwzględniają zakładki ustawień web/desktop.

Status (2026-11-24): lista Files używa tych samych ikon typów plików co web
i desktop, dobieranych po nazwie lub rozszerzeniu.

Status gałęzi rozwojowej (2026-12-13). Logo, nazwa Canopy i etykieta kanału
wydania przesuwają się w tym samym tempie co lista Threads lub Bots. Gdy zakładki
się zatrzymują, cały wiersz przewija się dalej pod ikonami paska stanu aż za
górną krawędź ekranu. Działa to również na krótkich listach.
Na iOS i Androidzie 12 lub nowszym wiersz rozmywa się ku górze
tak jak wiadomości w wątkach i czatach z botami. Na starszym Androidzie
zasłania go gradient. Czytnik ekranu może odczytać widoczną nazwę aplikacji
i etykietę kanału. Przełączenie między Threads i Bots od razu pokazuje wybraną
listę i zachowuje stopień zwinięcia nagłówka.
Przełącznik modułu, wyszukiwarka i akcje listy zatrzymują się pod paskiem stanu.
Gradient i drzewo pozostają na miejscu przy pociągnięciu listy w dół i zanikają
w miarę chowania nazwy. Lista zaczyna się bezpośrednio pod kontrolkami lub widocznym banerem połączenia.
Nowe sugestie Habits mają powiadomienie w aplikacji i licznik w nawigacji ustawień.

Status (2026-11-24): ikona Settings otwiera General, a skróty otwierają wskazaną sekcję.
Zmiana sekcji zastępuje bieżący panel. Jedno cofnięcie zamyka Settings i wraca do ekranu,
z którego je otwarto. Menu sekcji na telefonie i panel boczny na tablecie zachowują
wyszukiwanie i pozycję listy. Każda odwiedzona sekcja ma własną pozycję przewinięcia
na czas otwarcia ustawień.

Status (2026-11-28): w kompozytorze wspólna lista `#` wyszukuje wątki, zgłoszenia Linear, Jira i GitHub oraz pull requesty GitHub. Dla repozytorium workspace’u korzysta także z konta w Settings → GitHub.
Szczegóły projektu pozwalają zapisać kolor i przywrócić dobór automatyczny.

Status: opis zaimplementowanego kodu (2026-11-23), w tym czterech wariantów ikony Canopy
na ekranie głównym telefonu, podczas parowania i w nagłówku sidebara. Kafelek
w nagłówku ma bok 32 dp w każdym kanale. Wydania iOS korzystają z tych samych
projektów Icon Composer co macOS. Znak wodny
kanału zaczyna się poniżej górnego bezpiecznego marginesu i zanika przed listą
wątków i botów. W Nightly, Becie i Dev gradient pod drzewem obejmuje także tło paska stanu.
Dzienny ping użycia wymaga ręcznego włączenia. Settings → Appearance
zapisuje schemat kolorów, oba motywy i szerokość wątku w instalacji aplikacji.
Karty edytowalnych plików Markdown mają tryby **Edit**, **Source** i **Rendered**.
**Rendered** współdzieli renderer plików z web/desktop, w tym bezpieczny HTML,
lokalne obrazy, Mermaid i wzory KaTeX.
Od 2026-11-23 opis obejmuje zamykanie banerów powiadomień przesunięciem w górę.
Profile EAS przypinają Bun 1.4.5
dla lockfile w wersji 3. Kompozytor pokazuje przypisany [profil Sandbox](sandbox-profiles.md).
Rozszerzenie podglądu powiadomień na iOS deklaruje wymagane przez App Store Connect `CFBundleName`.
Steer od bota pokazuje nazwę nadawcy także po wznowieniu zapisanego strumienia historii.
Edytor zaplanowanych zadań pozwala wybrać profil dla nowego wątku.
Dostęp wątków do konektorów konfiguruje się dla projektów.
Opis obejmuje wybór modelu Habits w Settings → Memory niezależnie od workera, import skilli z publicznych
witryn HTTPS, usypianie wątków, dostępny offline wykaz licencji open source
oraz osobne aktualizacje Canopy i CLI dostawców. Ukończone przygotowanie wątku
domyślnie zwija kroki do wiersza „Thread prepared”. Pierwsza tura zastępuje
podgląd przygotowania w tej samej liście i zachowuje pozycję czytania.
Na szerokim oknie iOS i Androida sidebar i rozmowa przesuwają wspólną krawędź
podczas zwijania i rozwijania.
Uchwyt na tej krawędzi zmienia szerokość sidebara i zapisuje ją lokalnie.
Pasek wątków ma osobne przyciski sortowania i filtrowania po projekcie.
Po nich są „Add project” i „New thread”, w tej samej kolejności co w web i desktop.
Usunięcie otwartego bota z paska bocznego lub jego ustawień zamyka jego rozmowę.
Licznik i akcja **Update Canopy** na telefonie wynikają z planu instalacji Canopy.
Komunikat o restarcie znika po potwierdzeniu powrotu gatewaya lub wersji docelowej.
Stan gotowości binarnego gatewaya kończy także zapowiedź restartu bez zmiany wersji.
Zmiana wątku nie przedłuża wyświetlania wyniku.
Puste pole wiadomości w wątku zajmuje jeden wiersz do ustawienia fokusu i wraca do tej wysokości po wysłaniu szkicu.
Settings → App updates pokazuje start i zamykanie gatewaya oraz etapy aktualizacji workerów.
Do serii 0.7 przeniesiono wygaszanie zapowiedzi restartu po potwierdzeniu gotowości binarnego gatewaya bez zmiany wersji.
Wiadomości agenta w rozwiniętej aktywności tury mają dodatkowy odstęp pionowy.
Stany źródeł Usage są widoczne w sekcji **Recording gateways**. Podsumowanie
podaje liczbę raportów bez kompletnego kosztu.
Settings → Providers pozwala edytować ustawienia CLI instancji Claude, Codexa i Groka.
Zakres All workers zapisuje wspólne klucze, a zakres pojedynczego workera
pozwala je nadpisać i wyświetlić dziedziczone wartości.
**Preview syntax** koloruje JSON i TOML w lokalnym podglądzie na żądanie.
Podgląd wspólnych ustawień również pokazuje kolory. Pole edycji zachowuje
natywne zaznaczanie i kompozycję tekstu.
Klient sprawdza JSON Claude po przerwie w pisaniu, wskazuje błąd przy polu
i blokuje wysłanie zapisu do czasu poprawienia tekstu.
Zamknięty przyciskiem × osiągnięty cel pozostaje ukryty po ponownym otwarciu wątku i restarcie aplikacji.
Aplikacja używa Expo SDK 58.0.26.
Menu wątku pozwala go uśpić, zmienić termin lub wybudzić. Uśpione wątki pozostają
dostępne w zwijanej sekcji **Snoozed** z pełną historią i aktywnym kompozytorem.
Sekcja **Snoozed** znajduje się tuż za aktywnymi wątkami, a **Archived** zamyka listę.
Powiadomienia push mogą pokazywać podglądy odszyfrowywane na telefonie.
Relay Canopy może aktywować się automatycznie po atestacji aplikacji.
Aplikacja automatycznie ponawia atestację przed wygaśnięciem poświadczenia.
Domyślny limit załączników to 40 MiB na plik i 100 MiB na wiadomość. Aplikacja
stosuje limity z ustawień Network access po ich pobraniu.
Na liście wątków stan pracy pokazuje etykietę „Working” z czasem, tak jak w web i desktop.
We własnych wiadomościach, wiadomościach agenta i rozwiniętym rozumowaniu można zaznaczyć fragment do skopiowania lub zacytowania.
Właściciel może potwierdzić Full access dla zadania uruchamiającego nowy wątek przy każdym wykonaniu.
Przy przewijaniu w górę telefon [doczytuje historię](#wyświetlanie-rozmowy-i-nawigacja)
po jednej stronie, dopóki widać początek wczytanej rozmowy.
Przy zgodnych checkpointach połączenie na żywo pozostaje otwarte.
Przy otwarciu wątku telefon pobiera pytania i zgody tylko od subagentów z oczekującym żądaniem.
Przy wklejaniu i upuszczaniu
Android sprawdza dostawcę i grant odczytu URI. Katalog szkiców kompozytora na iOS
ma ustawione wykluczenie z kopii zapasowej. Listy wątków i botów uwzględniają
wysokość banera aktualizacji i stanu połączenia. Wysyłanie wiadomości i start tury
zachowują położenie rozmowy. Natywny raport Usage pokazuje
historię kosztów i skrócone liczby tokenów z gatewaya, podział według workera oraz dzienny wykres według dostawcy.
Wątki pokazują strumieniowany tekst linia po linii, tak jak web i desktop.
Pobieranie historii wątku ma osobny stan synchronizacji.
Na liście Bots jednoliniowy podgląd ostatniej wiadomości zachowuje formatowanie Markdown,
a czas i licznik są wyrównane przy menu wiersza.
W czacie bota widać odbiór wiadomości ze Slacka i bieżącą czynność bota.
Przebiegi rutyn są w [panelu bota](#panel-bota-i-historia-rutyn).
Czat bota domyślnie zwija serie zdarzeń, tak jak web i desktop. Po dotknięciu
lista utrzymuje nagłówek w granicach dostępnego przewinięcia. Na Androidzie podczas
ręcznego przełączenia grupy tylko korekta nagłówka steruje przewijaniem.
Aktywny czat bota potwierdza odczyt najnowszych wiadomości i odświeża licznik listy Bots.
Telefon i tablet pozwalają wybrać kolejność zakładek
i zatrzymać pracę modułu Threads albo Bots na koncie właściciela.
Kompozytor uwzględnia jawnie zapisane uprawnienia wątku u wszystkich dostawców. Nowy wątek od razu pokazuje prompt
i checklistę rzeczywistego przygotowania przed startem agenta, we wspólnej geometrii
nagłówka, osi czasu i kompozytora. Czat bota pozwala wysyłać kolejne wiadomości
podczas odpowiedzi i ma osobny przycisk zatrzymania. Kompozytory i ustawienia botów
pokazują zwarte menu Speed z ikonami szybkości i wspólnym glifem podwójnego pioruna dla Ultrafast,
zgodnie z katalogiem modeli danego konta. iOS utrzymuje najnowsze wiadomości
nad kompozytorem po nadejściu kolejnych tur, a „Show latest” ma okrągły stan naciśnięcia.
Korekta przewijania chroni przed rekurencyjnym `scrollTo` podczas zmian insetów klawiatury na iOS.
Wydania beta pomijają buildy iOS i wysyłkę do TestFlight, zachowując zgodne OTA.
Telefon automatycznie sprawdza i pobiera zgodne OTA podczas używania aplikacji.
Propozycje odpowiedzi pomijają wpisy kolejki zużyte przez odczyt agenta lub steer;
starsze, porzucone notatki platformy nie blokują późniejszych propozycji ([ui-api.md](ui-api.md#proponowane-odpowiedzi)).
Pole nie powiększa się od kolejnych cykli fokusu i chowania klawiatury.
Na iOS pierwsze tapnięcie przycisku po wpisaniu tekstu uruchamia jego akcję także przy otwartej klawiaturze.
Subagenci i kolejka otwierają przewijane listy przy swoich nagłówkach.
Akcja „Steer” ma widoczną etykietę obok ikony.
Nad wątkiem tło nagłówka płynnie przechodzi w rozmowę, a powrót do listy używa strzałki.
Switch tab pozwala zamykać karty plików i podglądów bezpośrednio z listy.
Wątek z usuniętym worktree pozostaje tylko do odczytu i pozwala kontynuować w nowym worktree.
Zarchiwizowany wątek pokazuje informację o archiwizacji i akcję odarchiwizowania zamiast kompozytora.
Worktrees opisuje odrzucanie lokalnych plików przez reguły Archived/Deleted threads.
„What's new” sortuje notatki
metodami dostępnymi w Hermesie bez `Array.prototype.toSorted`.
Zasobnik ma tę samą szerokość co kompozytor i własną dolną krawędź.
Sidebar ma zwijane grupy projektów i worktree, zwarte wiersze oraz jeden wybór „Group by”.
Wyszukiwanie ustawień współdzieli z web/desktop dopasowanie słów niezależne od
kolejności i interpunkcji oraz słowa kluczowe sprzątania w Threads i Worktrees.
Domyślne wybory nowego wątku
i filtr ulubionych modeli oraz opcjonalna retencja archiwum są zgodne z web.
Kompozytor nowego wątku zachowuje położenie przy doczytywaniu worktree i gałęzi.
Zarządzanie projektami jest dostępne w Settings → Projects.
Przesuwanie obrazów wyklucza podwójne stuknięcie do powiększania.
Galerie agenta czekają na koniec swojej tury,
a kompaktowanie kontekstu rozdziela sekcje pracy.
Edytor cytatu ma podgląd fragmentu i stałą stopkę z komentarzem oraz zapisem ponad
klawiaturą; przycinanie fragmentu otwiera osobny tryb edycji w tym samym arkuszu.
Nagłówek wątku używa tytułu rozmowy jako karty, a wskaźniki limitów w sidebarze
mają szerokość 40 dp, zgodną z web/desktop. Preview obsługuje Browser/Desktop/Device
przez natywny transport, z wyborem celu i bezpośrednim sterowaniem. Otwiera pełny
ekran ze stałą belką zamknięcia i opcjonalnie ukrytymi kontrolkami; ładowanie
celów i komunikaty nie zmieniają obszaru obrazu.
Szczegóły wątku używają zwartego układu web/desktop: jednoliniowych metadanych,
subtelnych separatorów i akcji przy nagłówkach sekcji. Pokazują stan connectorów
w bieżącej turze oraz mały przełącznik Auto-archive after merge z opisem pod ikoną informacji.
Settings → Projects pokazuje zwartą listę projektów i osobne szczegóły; dodawanie
prowadzi przez workera, źródło i katalog z wirtualizowaną listą oraz stałą stopką.
W szczegółach projektu **Project image** otwiera bibliotekę zdjęć i natywne
kadrowanie 1:1. Zatwierdzenie kadru zapisuje zdjęcie. Po usunięciu zdjęcia
Canopy pokazuje inicjały projektu. Pole **Project color** ustala ich kolor jako
wartość szesnastkową, a reset przywraca **Automatic**.
W bibliotece skilli i marketplace’ów wybór konta zależy od adresu źródła.
Dla GitHuba lista obejmuje konta z Settings → GitHub oraz pasujące konta connectorów.
Dostępność w wydaniach zależy od kanału.

Natywna aplikacja Expo/React Native działa na iOS i Androidzie. Obsługuje wątki,
boty, pliki i załączniki, zgody oraz ustawienia. Z gatewayem paruje się przez
Network access: klient przypina certyfikat TLS i dostaje odwoływalny token urządzenia.
To osobny klient natywny, a nie mobilny widok web.

W **Settings → General → Modules** właściciel włącza lub wyłącza Threads i Bots.
Zakładki zawsze mają kolejność Threads, Bots, a po uruchomieniu aplikacja pokazuje
pierwszy włączony moduł. Przy jednym module aplikacja ukrywa przełącznik list i blokuje
wyłączenie ostatniego modułu. Zmiany na innych urządzeniach docierają przez
strumień ustawień właściciela. Telefon zachowuje ostatni zestaw modułów dla danego
parowania, by użyć go również offline. Wyłączenie modułu usuwa jego ekrany
ze stosu nawigacji i ukrywa jego ustawienia, alerty i odnośniki w drugim module.
Bezpośredni link do wyłączonej rozmowy otwiera dostępny moduł. Gateway wstrzymuje
automatyzacje wyłączonego modułu również wtedy, gdy aplikacja mobilna jest zamknięta.

Na liście **Bots** nazwa i podgląd wiadomości mają wspólną lewą krawędź i mieszczą się
po jednej linii. Podgląd zachowuje pogrubienie, kursywę, przekreślenie i krój pisma dla kodu.
Linki pokazują etykiety, obrazy tekst alternatywny, a komórki tabel i elementy list
są rozdzielone spacjami. Dotknięcie podglądu otwiera rozmowę. Czas i widoczny licznik
są wyrównane do prawej krawędzi treści, przed przyciskiem menu. Gdy licznik znika, podgląd odzyskuje jego miejsce,
a awatar, czas i menu zachowują położenie.

W **Threads** można zmienić i przywrócić domyślne ustawienia nowych wątków, edytować
profile sandboxa i ustawić **Auto-archive after merge**. Projekt może odziedziczyć
lub nadpisać tę regułę. **Notify agent about pull requests** jest domyślnie włączone
w **Settings → Threads**. W szczegółach projektu **Use my default** dziedziczy wartość
konta, a **On** i **Off** ją nadpisują.

W **Settings → Appearance → Interface** opcja **Context display** określa sposób
wyświetlania ostatniego pomiaru dostawcy przy kompozytorze. Domyślnie jest wyłączona.
**Circle** pokazuje pierścień, **Text** liczbę użytych tokenów i limit w skróconym
zapisie, **Bar** pasek z procentem, a **Percentage** sam procent użycia zaokrąglony
w dół. Dotknięcie wskaźnika otwiera popover z tym samym procentem i dokładną liczbą
tokenów. Do pierwszego pomiaru kompozytor rezerwuje miejsce na wybrany wskaźnik.
W **Text** i **Percentage** cyfry zmieniają się od razu przy systemowym ograniczeniu ruchu.

Settings → Threads → Archiving → Archived threads zawiera przełącznik automatycznego
usuwania i dowolną liczbę dni (1–36500); domyślnie jest wyłączony. Edycja tworzy
szkic ustawienia, a **Save** zapisuje całość do gatewaya. Retencja obejmuje
istniejące archiwum i trwale usuwa historię, z odroczeniem dla zachowanych forków;
nie usuwa plików workspace. Szczegóły: [database-retention.md](database-retention.md).

## Pierwsze zadanie i odkrywanie funkcji

Przed parowaniem telefonu można zobaczyć fikcyjne wyniki trzech zadań.
Podgląd nie wymaga konta pocztowego, plików ani połączenia z gatewayem.

Po sparowaniu **Settings → Appearance → Navigation → Account → Tips and examples**
steruje [wskazówkami na koncie](onboarding.md#wskazówki-i-przykłady).
Po wyłączeniu znika też podpowiedź w wyszukiwarce rozmów. **Today** ma własny
przełącznik. Menu **Tools** nadal otwiera bibliotekę i pomoc. Ponowne włączenie
przywraca wybory zapisane dla danego parowania.

Na nowej instalacji po sparowaniu powitanie wymaga włączonych wskazówek.
Pojawia się, gdy gateway zwraca
`offerOnboarding`, moduł Threads jest włączony, a właściciel nie ma projektu,
historii wątków ani rozpoczętego szkicu. **Skip introduction** pomija je
na tym urządzeniu. **Set up Canopy** prowadzi do ustawień komputera, agenta,
projektu, importu i kont narzędzi.

Przy włączonych wskazówkach **Explore Canopy** i **Today** mają podpisane skróty pod wyszukiwarką na liście
rozmów. Ich widoczność oraz podpowiedzi można zmienić w **Settings → Appearance →
Navigation**. Ukryte widoki nadal otwiera menu **Tools**. Z tego menu można
też otworzyć **Ask about Canopy** lub wrócić do konfiguracji. Wpisanie pytania
na liście rozmów proponuje przejście do pomocy lub planowania przeglądu wiadomości.

- Katalog, dopasowanie próśb po polsku i angielsku, słownik i interpretację
  terminów współdzielą klienci przez `@canopy/client-state/discovery`.
  [Opis przykładów](onboarding.md) obejmuje 14 szkiców i 13 przejść do funkcji.
  Na telefonie **Ready to use** sprawdza widoczne modele, komputer, wymagane
  narzędzia i dostęp do kont dla projektu. **For you** łączy dostępne zadania,
  ulubione i ostatnie przykłady. W preferencjach zapisują się identyfikatory
  przykładów. Telefon ma własne ustawienia dla każdego parowania.
  Klawisz wyszukiwania otwiera plan przeglądu wiadomości lub pierwszy pasujący
  przykład. Gdy filtr ukrywa wszystkie wyniki, klawisz odsłania dopasowania
  w całym katalogu. Przy braku wyników pytanie trafia do **Ask about Canopy**.
- Przy włączonych wskazówkach **Show me how** pokazuje podpowiedź przy kolejnym kroku na ekranie lub w arkuszu.
  Można zamknąć ją bez porzucania formularza. Trasy Expo Router przenoszą losowy
  identyfikator. Dane wpisane w pytaniu, planie lub poleceniu pozostają w pamięci
  bieżącego parowania do wyjścia z powiązanych ekranów. Otwarty szkic korzysta
  już ze zwykłego zapisu i synchronizacji szkiców. Zamknięcie procesu kończy przewodnik.
- Przy przejściu do pracy na własnych materiałach sześć przykładów usuwa dane
  demonstracyjne i czeka na treść lub odpowiedni załącznik. **Open draft** prowadzi do
  edytora. **Keep draft** zachowuje dotychczasową pracę, **Replace draft** wymaga
  jawnego wyboru. **Review access** pokazuje zakres pracy agenta. Wysłanie wymaga
  osobnego działania użytkownika. Wznowienie korzysta z zapamiętanego projektu
  i workspace’u szkicu.
- **Plan a message check** zachowuje prośbę i proponuje źródło, jeśli można
  je rozpoznać. Przed zapisem użytkownik sprawdza projekt, model i harmonogram.
  Dla poczty i Slacka obowiązuje dostęp projektu do konta i tryb **Ask first**.
  **Scheduled tasks** pozwala edytować i wstrzymywać zadania. **Today** łączy
  priorytety dnia, oczekujące decyzje, bieżącą pracę, wyniki i nadchodzące zadania.
  Każda sekcja ma własną kartę z ikoną. Dłuższe listy aktywności i harmonogramów
  pokazują pierwsze cztery pozycje i łączną liczbę przy nazwie sekcji.
  **Show all** rozwija listę, a **Show fewer** ją zwija. Znak projektu oddziela
  jego nazwę od statusu. Dotknięcie wiersza ze strzałką otwiera rozmowę lub szkic.
- Pod odpowiedzią **Use again** pozwala przejrzeć pojedyncze polecenie lub dołączyć
  wcześniejsze dostępne polecenia właściciela. Po edycji można zapisać lokalny
  szablon albo otworzyć formularz harmonogramu, bota lub wstrzymanego workflow.
  **Save as skill** ma osobną ścieżkę opracowania instrukcji z rozmowy.
  Sugestie powtarzanych zadań są domyślnie wyłączone. Włączenie zapisuje lokalnie
  wzorce zamiast treści poleceń. Wyłączenie usuwa historię wzorców.
  Usunięcie parowania czyści zapisane dla niego szablony, wzorce i ukryte sugestie.
- Kreator bota oferuje sześć ról i edycję instrukcji. Po utworzeniu bota
  przykłady pierwszej wiadomości wypełniają szkic. W **Bot settings → Messengers**
  można ustawić nadawców, kanały i odpowiedzi dla kont Slack Bot, Telegram Bot
  i Discord Bot. Zmiany wymagają **Save route**. Trasami botów na połączonym
  komputerze zarządza się na tym komputerze.
- W **What’s new** odnośniki do obsługiwanych funkcji otwierają właściwy ekran
  lub przykład.

## Autoresearch

W menu **Tools** na liście rozmów wybierz **Open Autoresearch**. Pozycja wymaga
włączonego modułu Threads. Historia ze sparowanego gatewaya ma po 50 badań na stronie.
Wyszukiwanie pytań, metryk i nazw workerów obejmuje widoczną stronę.

**Filter threads → Include research threads** pokazuje rozmowy planisty i agentów
na liście oraz w archiwum. Pytania i prośby o zgodę są widoczne również
przy wyłączonym filtrze. [Powiadomienie](notifications.md#autoresearch)
o zakończeniu otwiera wynik. Po zakończeniu, błędzie lub zatrzymaniu możesz użyć
**Delete run**. [Usunięcie badania](autoresearch.md#usuwanie-badania) wymaga
potwierdzenia. Dotyczy wszystkich urządzeń połączonych z tym gatewayem.

W szczegółach badania wybierz **Show agent activity**. [Podgląd pracy agenta](autoresearch.md#praca-agenta-na-żywo)
pokazuje bieżącą rolę, model, numer rundy, odpowiedzi i wykonywane czynności.
**Follow active** przełącza wątek wraz ze zmianą roli. Możesz też wybrać rolę
ręcznie. Panel obserwuje tylko wybrany wątek i nie oznacza go jako przeczytanego.
**Open thread** zamyka panel i otwiera pełną rozmowę. Opcja podglądu dotyczy
metod **Web sources** i **Experiment**.

W **New run → Research question** opisz cel badania i oczekiwany wynik.
Wybierz **Web sources** do sprawdzania hipotez
w źródłach, **Experiment** do pomiarów albo **Scenario file** do uruchomienia
[scenariusza v2](autoresearch.md#scenariusz-v2) na istniejącym workerze.
Wskaż projekt, workera, agenta i model. Do analizy źródeł możesz wybrać **No project**.
W projekcie Git do obu metod natywnych możesz użyć **Request worker**, a po
przygotowaniu maszyny wybrać **Use worker**. Kopia pomija lokalne zmiany poza commitem.

W długim polu przewijaj tekst palcem. Aby przewinąć formularz z otwartą
klawiaturą, zacznij gest poza polem.

W **Web sources** przy pytaniu wybierz **Set item target**, aby określić
minimalną liczbę różnych pozycji w [zbiorze](autoresearch.md#zbiór-z-ocenami).
Możesz też podać odsetek pozycji, które mają przejść recenzję (1–100%).
Canopy zapisuje cel w pierwszym wierszu **Research instructions**.
**Edit item target** zmienia cel, a **Remove target** usuwa ten wiersz.
W rozmowie o planie i na ekranie **Review setup** zobaczysz cel osobno
od treści instrukcji. Gdy propozycja zmienia lub usuwa cel, zobaczysz
ostrzeżenie. Przy ustawieniach, które agent proponuje usunąć, pojawi się
**None**. W edytorze ręcznym nadal widać pełny tekst instrukcji z wierszem celu.

**Plan with agent** wysyła pytanie do planowania w osobnym wątku.
W **Message and run limits** możesz wcześniej dodać wskazówki dla agenta
i ustawić limity. Agent może zaproponować niższe limity. Wyższe ustaw samodzielnie.
W **Scenario file** limity pochodzą z pliku, a wskazówki dodasz w **Message for the agent**.
Planowanie używa wybranego modelu i może kosztować.

**Set up manually** otwiera edycję bez wysyłania wiadomości. W trakcie rozmowy
możesz wybrać **Edit setup** albo przenieść proponowane zmiany do formularza
przez **Apply proposal**. W **Web sources** i **Experiment** pod pytaniem znajdziesz
**Research instructions**. Rozwiń **Search strategy and agents**, aby zmienić
strategię lub role. **Return to planning** wraca do rozmowy bez wysyłania wiadomości.

W sekcji **Drafts** na liście Autoresearch znajdziesz szkice nowych badań i kopie przebiegów.
Canopy automatycznie zachowuje zmiany, w tym niedokończone liczby, rozmowę
o planie i niewysłaną wiadomość. Pusty formularz nie tworzy szkicu. Szkice
pozostają tylko w pamięci aplikacji na tym urządzeniu. Znikają po zakończeniu
procesu aplikacji lub zmianie parowania. **Discard draft** wymaga potwierdzenia
i usuwa tylko lokalny szkic. Agent może dalej pracować w wątku planowania.
Po potwierdzeniu startu badania Canopy usuwa jego szkic automatycznie.

Możesz wrócić do wątków zaraz po wybraniu **Plan with agent** lub **Send reply**.
Wyjście z formularza nie przerywa wysyłania. Po powrocie do Autoresearch
wybierz szkic w **Drafts**. Aplikacja sprawdza wynik bez ponownego wysłania
wiadomości. Bez połączenia możesz edytować szkic. Połącz się z gatewayem,
aby odebrać odpowiedź, wysłać wiadomość, zweryfikować ustawienia lub rozpocząć
badanie. Po zmianie projektu, workera lub modelu kolejna wiadomość rozpocznie
nową rozmowę. Propozycję możesz zastosować, jeśli wartości w formularzu
odpowiadają tym z chwili wysłania wiadomości.

Gdy Canopy odrzuci propozycję, w pustym polu **Reply to the agent**
może pojawić się prośba o poprawkę. Możesz ją edytować lub usunąć. Wiadomość
wyślesz przyciskiem **Send reply**. **Templates** przechowuje konfiguracje na gatewayu.
**Clone run** kopiuje ustawienia, a **Branch from trial** tworzy eksperyment
od wybranej zakończonej próby. Po powrocie do szkicu sprawdź ponownie uprawnienia
agentów i potwierdź wymagane zgody. Każdy nowy przebieg wymaga **Validate setup**
i osobnego startu z ekranu **Review setup**.

W **Web sources** i **Experiment** pole [**Agent permissions**](autoresearch.md#uprawnienia-agentów)
pokazuje domyślny tryb nowych wątków w wybranym projekcie. Możesz zmienić go
przed walidacją. Ekran **Review setup** pokazuje tryb dla wszystkich agentów badania.

W badaniach Canopy ustaw [warunki zakończenia](autoresearch.md#kiedy-badanie-się-kończy).
**Run without a round limit** wyłącza limit rund. W eksperymencie wybierz
skrypt, metrykę i kierunek. **Evaluator settings** zawiera ziarno losowe, czas
na pomiar, opcjonalne ograniczenie metryki i cache. Możesz określić role,
strategię, etapy, powtórzenia, serię parametrów i zakres plików.
Pomiar wymaga **Full access**. Zmiany kodu wymagają obrazu Dockera.

Opcja **Choose the implementer automatically** w eksperymencie lub **Choose the
reviewer automatically** w badaniu źródeł powierza Canopy wybór drugiego agenta.
W **Experiment** włącz **Set up workers and files**. Możesz dodać workery projektu,
wybrać pulę z osobnym limitem kosztów, liczbę równoległych prób i ścieżki plików.
W **Review setup** sprawdź przydziały i wersje danych przed startem.

W zakładce **Workers** dotknij rundy na karcie workera, aby przejść do pomiaru.
**Use as inputs** otwiera nową konfigurację z zapisanymi plikami. **Restore inputs**
i **Restore outputs** odtwarzają pliki w nowym katalogu na głównym workerze.
Telefon pobiera tylko opis wersji i postęp przesyłania.
[Zasady przydziału i transferów](autoresearch.md#badanie-rozproszone)

[Zasady wykonania i cache](autoresearch.md#worker-dane-i-wyniki)

Na ekranie badania sprawdzisz postęp i otworzysz wątki badacza, implementera
lub recenzenta. **Queue a hypothesis** dodaje pomysł. Szczegóły obejmują
próbki pomiarów i zapisane pliki, a przy dodatkowych celach **Overview**
pokazuje też **Pareto frontier**.
**Pause run** pozwala dokończyć bieżący krok. **Resume run** wznawia pracę.
Po potwierdzeniu **Stop run** nie można już wznowić badania. Zamknięcie aplikacji
pozostawia badanie pod kontrolą gatewaya.

- **Overview** pokazuje najlepszy pomiar i punkt odniesienia albo rozkład ocen źródeł.
  Widać tu również czas, koszt modeli, obiecujące gałęzie i ostatnie wyniki.
  Dotknij zakresu na wykresie, aby go przybliżyć.
- **Branch map** pokazuje do ośmiu grup lub do dwunastu pojedynczych prób.
  Rozwijaj grupy i wracaj o poziom przez **Collapse**. **Show best path** prowadzi
  do najlepszego wyniku. Na szczegółowej mapie można przesuwać karty w polu widzenia,
  zmieniać skalę dwoma palcami lub przyciskami i dopasować widok.
- **Hypotheses** pokazuje po dziesięć pozycji. Wpisz fragment hipotezy lub `#42`,
  użyj filtrów, sortowania albo przypnij próbę. Dotknij wyniku, żeby zobaczyć
  przewidywanie, warunek obalenia, analizę i źródła lub różnice parametrów i pomiarów.
  **Isolate branch** otwiera tę gałąź. **Compare rounds** przyjmuje numer innej
  rundy, w tym 0 dla domyślnych ustawień eksperymentu.
- **Report** pokazuje końcowe wnioski. **Export report** w nagłówku udostępnia
  także wyniki cząstkowe jako Markdown. Android wyświetla wybór miejsca zapisu,
  a iOS otwiera systemowy arkusz udostępniania.

## Automations

W menu **Tools** na liście rozmów wybierz **Open automations**. Ekran pokazuje
przepływy bieżącego gatewaya oraz **Scheduled tasks**. Zaplanowane zadania mają
ten sam edytor, historię i obsługę połączonych komputerów co w ustawieniach.
Przy starszym gatewayu można nadal korzystać z zadań, a lista przepływów prosi
o aktualizację.

**New workflow** otwiera pusty przepływ z ręcznym wyzwalaczem. Można też wybrać
jeden z sześciu szablonów lub skopiować zapisany przepływ przez **Duplicate workflow**.
Nowy przepływ i kopia są wstrzymane. Na liście przełącznik od razu zapisuje zmianę.
W edytorze obowiązuje ona po **Save**. Menu przepływu pozwala też go usunąć
oraz ręcznie uruchomić włączony przepływ z wyzwalaczem ręcznym lub harmonogramem.
Razem z przepływem znikają historia wykonań i scenariusze. Utworzone wątki pozostają.

- **Steps** pozwala zmienić nazwę, stan i kolejność wykonania. Dotknij kroku, aby
  ustawić wyzwalacz, warunek lub akcję. Przy **Next step**, **If yes** lub **If no**
  dotknij nazwy następnego kroku lub **Add step**. Możesz wstawić krok, połączyć
  gałąź z istniejącym krokiem lub wybrać **End here**. Lista celów wyklucza pętle.
  **Done** wraca do szkicu. **Save** wskazuje krok wymagający poprawy.
- **Graph** pokazuje te same kroki i połączenia. Dotknięcie kroku otwiera jego
  pola. Przeciągnięcie przesuwa krok lub widok, a dwa palce zmieniają skalę.
  **Arrange steps** porządkuje układ. Współrzędne zapisują się razem z grafem.
- **Preview** symuluje zdarzenie dla bieżącego szkicu. Pokazuje ścieżkę, wyniki
  warunków oraz rozwinięte tytuły i wiadomości. Test nie uruchamia akcji
  ani nie tworzy wpisu w historii.
- **Runs** pokazuje historię zapisanego przepływu, wynik ostatniego sprawdzenia
  i kolejny termin. Kartę można też otworzyć przez **View runs** w menu przepływu.
  Przy każdym kroku widać [stan wykonania](ui-api.md#automations), np. oczekiwanie
  na zgodę albo błąd. **Completed** wymaga pomyślnego zakończenia zleconych tur.
  Starsze zlecenia bez powiązania z turą mają oznaczenie **Sent**.
  **Open answer** otwiera odpowiedź z właściwej tury, **Open turn** jej początek,
  a **Open thread** wątek z bieżącą pracą lub decyzją. **Refresh** ponawia odczyt.
  Aplikacja odświeża historię po powrocie na ekran i co 30 sekund, gdy na widocznym
  ekranie są niezakończone uruchomienia i telefon ma połączenie.

Aplikacja używa [metod właściciela](protocol.md#automatyzacje-w-api-ui)
przez kanał sparowanego urządzenia. Równoczesna edycja na innym urządzeniu
nie nadpisuje nowszej wersji. Po konflikcie wróć do listy i otwórz przepływ ponownie.
Gateway wykonuje [wyzwalacze i akcje](ui-api.md#automations) także po zamknięciu
aplikacji. Obowiązują te same limity źródeł, zasady wyboru wątku i uprawnienia
**Ask first** co na komputerze.

### Testowanie przepływu na telefonie

W **Preview** zacznij od przykładu lub wybierz źródło danych.

- **Import JSON** otwiera dane podglądu. Możesz je zmienić, wkleić jeden płaski
  obiekt JSON lub wybrać plik przez **Choose file**. **Apply JSON** sprawdza dane
  i zastępuje wartości w podglądzie. Brakujące pola pozostają puste poza zdarzeniem
  i usługą wynikającymi z wyzwalacza oraz polami wyliczanymi.
- **Load issues**, **Load pull requests** lub **Load threads** pobiera na żądanie
  bieżące rekordy z projektu wyzwalacza. Dotknij rekordu, aby użyć jego danych.
  Symulowane zdarzenie nie musi wystąpić naprawdę. Dla harmonogramu wybierz
  **Scheduled** albo **Manual**.
- **Show all fields** rozwija pozostałe pola. Zmiana karty lub kroku zachowuje
  dane do czasu zmiany wyzwalacza albo zamknięcia edytora. **Reset** przywraca przykład.

W zapisanym przepływie otwórz **View scenarios**. Sprawdź dane przez **Review inputs**,
podaj nazwę i wybierz **Save scenario**.
Gateway przechowuje wszystkie pola wejściowe i oczekiwaną ścieżkę, także dla
niezapisanego szkicu kroków. Przed zapisem usuń sekrety i dane prywatne.
Możesz zapisać do 20 scenariuszy na przepływ. Zapis scenariusza ma osobną wersję
i nie zmienia przepływu.

Dotknij scenariusza, aby ponownie sprawdzić jego dane na bieżącym szkicu.
**Path matches** i **Path changed** porównują kroki i wyjścia z warunków,
bez porównywania treści wiadomości. **Unsaved inputs** oznacza, że dane podglądu
nie są zapisane. **Update scenario** zastępuje dane i oczekiwaną ścieżkę.
Po zmianie nazwy możesz też wybrać **Save as new**. Scenariusz niezgodny
z wyzwalaczem można usunąć. W razie konfliktu wybierz **Refresh** i sprawdź
aktualne scenariusze przed ponownym zapisem.

## Dzienny ping użycia

Po włączeniu Canopy na iOS i Androidzie wysyła do tego samego raportu Umami co
[desktop](desktop.md#dzienny-ping-użycia) jeden udany ping na dobę UTC.
Po sparowaniu aplikacja sprawdza możliwość wysyłki
na starcie, przy powrocie na pierwszy plan i po odzyskaniu łączności na pierwszym
planie. Android wymaga potwierdzonego przez system dostępu do internetu. Na iOS
Expo raportuje dostępność sieci, która może nie mieć drogi do Umami. Łączność
z gatewayem nie decyduje o wysyłce pingu. Żądanie ma limit 10 s. Po błędzie następne
zdarzenie może ponowić próbę po co najmniej 15 minutach. Aplikacja nie odpytuje
sieci cyklicznie. Deweloperskie sesje Metro pomijają ping.

Przełącznik **Send daily usage ping** jest domyślnie włączony w nowej instalacji.
Dotychczasowe instalacje bez zapisanego wyboru zachowują ustawienie wyłączone.
Aplikacja sprawdza datę instalacji, a na Androidzie także datę aktualizacji.
Historia uruchomień, zapisane parowanie lub data poprzedniego pingu również
wskazują istniejącą instalację. Przy braku wiarygodnej daty instalacji ping
pozostaje wyłączony do ręcznego włączenia.
Ustawienie można zmienić podczas parowania albo w **Settings → General → Privacy**.
Wybór działa bez restartu i pozostaje lokalnie po aktualizacji lub zmianie parowania.

Sygnał zawiera wersję Canopy, platformę `ios` lub `android`, język,
rozmiar ekranu w dp i rodzinę architektury CPU, jeśli klient ją rozpoznaje.
Stały User-Agent `Mozilla/5.0 (compatible; Canopy)` pomija model urządzenia i
wersję systemu. Żądanie nie zawiera identyfikatora użytkownika ani urządzenia,
tokenu parowania, ciasteczek ani danych o aktywności w Canopy. Odbiorca widzi
adres IP połączenia HTTPS.

## Instalacja i dostępność

- **iOS:** dystrybucja przez TestFlight. Workflow wydania wysyła nowy build,
  jeśli zmienił się runtime natywny nightly lub stable; buildy bety są ręczne.
  Dostęp do TestFlight wymaga zaproszenia.
- **Android:** instalacja ręcznie zbudowanego APK. Publikacja wydania nie tworzy
  APK automatycznie; maintainer buduje zgodny runtime osobno.
- **Aktualizacje OTA:** zgodne zmiany JS i assetów trafiają do zainstalowanej
  aplikacji właściwego kanału. Zmiana runtime wymaga nowego IPA/APK.
- **Development:** lokalny development build Expo, nie Expo Go ani Expo web.

Procedury: [development build Androida](#android-emulator-lokalny-development-build),
[iPhone i symulator iOS](#iphone-i-ios-simulator),
[wydania TestFlight i OTA](#wydania-mobilne-testflight-i-ota).
Opis funkcji poniżej dotyczy bieżącego `dev`; ich dostępność zależy od wersji
gatewaya i klienta, kanału oraz runtime zainstalowanego buildu.

## Licencje open source

**Settings → Open-source licenses** pozwala wyszukać komponent według nazwy,
wersji lub licencji i otworzyć dołączone teksty prawne. Przed parowaniem ten sam
wykaz otwiera **View open-source licenses** na ekranie parowania. Wykaz i teksty
są częścią pakietu JavaScript i działają bez połączenia z gatewayem ani internetem.

Konfiguracja Metro wywołuje `scripts/open-source-licenses.ts` przez Bun za każdym
razem, gdy Expo uruchamia bundler. Ta sama ścieżka generuje wykaz dla lokalnego Metro,
pakietu osadzonego w buildzie natywnym i eksportu EAS Update. Generator odczytuje
zainstalowane pakiety z workspace Bun i zachowuje dostępne pliki licencji oraz
noty upstream. Wykaz obejmuje graf zależności npm i dołączone noty natywne.
Pełny wykaz rozstrzygniętych zależności Maven i CocoaPods wymaga osobnego odczytu
z każdego buildu dla danej platformy i konfiguracji.

## Przygotowanie nowego wątku

Po wysłaniu aplikacja zwija kompozytor i zamyka klawiaturę, a potem otwiera
`/thread-starting/<clientRequestId>` z oryginalną wiadomością, wzmiankami,
załącznikami, cytatami i checklistą. Dopiero
po przygotowaniu aplikacja przechodzi do właściwego wątku. Kroki i ich statusy
pochodzą bezpośrednio z `CreateThreadWithProgress` przez natywny Connect i przypięty TLS,
bez BFF. Starszy gateway może przejść na unary `CreateThread` wyłącznie po
`Unimplemented` przed pierwszym zdarzeniem; wtedy lista pokazuje tylko zbiorczy start.
Starszy worker lub dom połączonego komputera także nie otrzymuje wymyślonego postępu.

Przy nowym worktree trwały wpis trafia na listę przed rozpoczęciem Git. Po otwarciu
go z listy zwykły widok wątku pokazuje stan przygotowania albo błąd z informacją
o powrocie do szkicu i blokuje kolejne wiadomości do zakończenia przygotowania.

Przygotowanie używa tego samego `ThreadHeaderBar`, `TimelineList`, granicy dnia
oraz `FloatingComposer` z zablokowanym `ComposerBox`; nie tworzy fikcyjnego wątku
ani tury. Szerokość rozmowy, safe area i wysokość rezerwy kompozytora są wspólne.
Przygotowanie używa jednorzędowego pola, tak jak otwarty wątek z pustym szkicem.
Krótki prompt jest zakotwiczony u góry także w świeżym wątku z jedną turą,
dopóki rozmowa mieści się nad kompozytorem. Gdy klawiatura i rozwijane pole
zajmą wolne miejsce, lista przesuwa wiadomości tylko o tyle, ile potrzeba,
żeby ostatnia pozostała widoczna. Przy zamykaniu klawiatury początek rozmowy
wraca pod nagłówek wraz z kurczeniem się pola. Checklista ma osobny wiersz listy.
Podczas przygotowania i pierwszej tury, gdy lista śledzi koniec rozmowy,
wyłączamy natywne kotwiczenie pierwszego widocznego wiersza. Na iOS wzrost
tego wiersza przesuwał początek rozmowy za nagłówek.
Po przewinięciu w górę przygotowanie zapamiętuje położenie promptu względem widoku
i odtwarza je przy zmianach checklisty,
po zmianie trasy i po nadejściu pierwszej tury. Kotwica pozostaje aktywna przy zmianach
wysokości pierwszej tury, a dotknięcie listy w otwartym wątku lub druga tura kończy tę ochronę.
Czytający przy końcu listy nadal widzi jej koniec. Widoczność przycisku
`Show latest messages` wynika z rzeczywistego offsetu listy po odtworzeniu kotwicy.
Zastąpienie trasy odbywa się bez animacji slajdu. Na ekranie wątku pierwsza tura
zastępuje podgląd z checklistą w tej samej natywnej liście.

Menedżer parowania utrzymuje do 40 przygotowań i deduplikuje aktywną operację po
niezmiennym `clientRequestId`. Nawigacja następuje przed checkpointem szkicu i RPC;
opuszczenie ekranu nie anuluje tworzenia. Potwierdzony wynik czyści tylko odpowiedni
szkic i zastępuje ekran przygotowania, jeżeli użytkownik nadal go ogląda. Checklista
zwija się do wiersza „Thread prepared” w chwili pojawienia się pierwszej tury.
Dotknięcie wiersza rozwija lub zwija kroki, a wybór pozostaje w bieżącej sesji
przy zmianie ekranu i odmontowaniu wiersza. Kroki w toku i przy błędzie są widoczne
od razu. Pusty wynik nie ma przełącznika. Checklista nie jest zapisywana
w transkrypcie ani odtwarzana z historii po restarcie. Zmiana parowania usuwa cache
i odcina stare subskrypcje przed zamknięciem magazynu szkiców.

Po zerwaniu strumienia lub restarcie klient odczytuje `GetComposerDraftDelivery`
z trwałego requestu i sprawdza aktywną operację co 3 sekundy. Nie wysyła ponownie
niepotwierdzonego tworzenia. Dla wysyłki powiązanej ze szkicem gateway utrzymuje
przygotowanie i rozliczenie potwierdzenia niezależnie od subskrypcji telefonu,
z własnym limitem oczekiwania 335 s, gdy tworzenie może wymagać checkoutu, lub 120 s
w pozostałych przypadkach. Zasada obejmuje połączone komputery. Klient czeka na
tworzenie wymagające checkoutu do 345 s. [Limity worktree](worktrees.md).
Potwierdzenie zwraca `threadId` w tym samym odczycie, bez ponownego RPC tworzenia;
utracone statusy pośrednie nie udają zakończonych kroków. Niepewny wynik i błąd
zachowują prompt oraz akcję
`Return to draft`; istniejące `Edit draft` rozpoczyna nową wiadomość po świadomym
wyborze użytkownika. Błąd kroku ma widoczny status `Failed`, a szczegóły są pod
`Show details`. Powrót na pierwszy plan lub zmiana sieci wznawia sprawdzenie
wyniku, bez automatycznego ponawiania tworzenia worktree. Błędy odczytu mają do
5 prób z odstępem do 30 s oraz ręczne `Check delivery`. Jeżeli starszy gateway
potwierdzi start bez identyfikatora, klient udostępnia `Open threads`.

### Workery z puli

W **New thread** dotknij nazwy workera w kompozytorze, otwórz wybór
workera i wybierz **Open worker pools**. Opcja pojawia się dla projektu
z dostępną pulą lub aktywnym przydziałem. Pula należy do gatewaya, z którym
sparowano telefon. W obu wariantach potrzebny jest workspace zwykłego projektu
na własnym, stałym workerze tego gatewaya. Aplikacja pomija **No project**, workery
z puli i workery połączonych komputerów, także gdy lista grupuje projekty
o tym samym repozytorium.

Arkusz pokazuje parametry puli, profil dostawcy, szacowaną stawkę, limit
czasu i zasady bezczynności. Domyślnie **Copy workspace** korzysta z katalogu
**Source workspace** na dostępnym workerze. Kopia obejmuje ostatni commit
(`HEAD`) tego checkoutu. **Include local changes** dodaje bieżące zmiany
i nieśledzone pliki z wyjątkiem wykluczeń. Podgląd pokazuje gałąź, skrócony
SHA commita, liczby plików i ewentualne wykluczenia. Jeśli pula ma włączone
`runSetup`, sekcja **Project setup** informuje przed zatwierdzeniem, że worker
uruchomi na kopii skrypt przygotowawczy z obrazu. Wykluczone zmiany pozostają
na workerze źródłowym. Worker pomija ignorowane pliki i wykryte sekrety w zmianach
lokalnych. Podejrzenie sekretu w commicie blokuje kopiowanie. Przed wysłaniem
sprawdź, czy projekt i metadane commita (m.in. autor i opis) nie zawierają
innych poufnych danych. [Zasady przekazywania projektu](worker-pool-transfer.md)

Zmiana puli, źródła lub zakresu kopii unieważnia podgląd. Po zmianie plików
na workerze źródłowym wybierz **Refresh preview**. Telefon przekazuje
do `RequestPoolWorker` niezmienioną rewizję z `PreviewPoolWorkspace` dla
tego wyboru. Sprawdź hosta, koszt pełnego uruchomienia i zakres plików.
Worker otrzyma również klucz i sekrety profilu agenta. Potwierdź przekazanie
kopii wybranej puli i wybierz **Copy and start worker**. Odświeżenie podglądu
wymaga ponownego potwierdzenia.

**Project source → Clone via SSH** jest dostępne, gdy gateway obsługuje
`PoolGit`. Jeśli to pierwsze klonowanie, otwórz **Manage SSH settings**.
Możesz też zacząć w **Settings → Projects → projekt → Workspaces → Manage pools**,
zanim utworzysz pulę.

1. Wybierz **Generate key**, a następnie **Copy public key**. Dodaj publiczny
   klucz wdrożeniowy do repozytorium z prawem tylko do odczytu.
2. Wpisz adres SSH repozytorium i gałąź. Wybierz **Get fingerprint** i porównaj
   cały odcisk z niezależnym źródłem, np. dokumentacją dostawcy Git.
   Potwierdź zgodność i wybierz **Check and save**. Zmiana adresu wymaga
   ponownej weryfikacji. Zapisanego połączenia mogą używać różne pule.
3. **Replace key** i **Delete key** usuwają poprzedni klucz i konfigurację SSH
   z Canopy. Usuń również wpis po stronie serwera Git. Po wymianie dodaj nowy
   klucz i skonfiguruj połączenie ponownie.

**Workspace for results** wskazuje, dokąd mają wrócić wyniki.
Ten worker może być offline podczas klonowania. Połącz go przed odbiorem wyników.

Po wybraniu SSH telefon zleca gatewayowi sprawdzenie zapisanej gałęzi
(`PoolGit`, akcja `check`). Porównaj adres repozytorium, gałąź i pełny SHA
w **Pinned commit**. Gateway pobiera tylko ten commit. Klucz prywatny zostaje
na gatewayu. Klon pomija lokalne zmiany i niewypchnięte commity. Canopy nie skanuje
tej kopii pod kątem sekretów i nie wypycha wyników automatycznie. Sprawdź zawartość,
potwierdź udostępnienie commita wybranej puli i wybierz **Clone and start worker**.
Telefon pomija podgląd lokalnej kopii. W `RequestPoolWorker` ustawia `gitHead`
na sprawdzony SHA, `revision` na `checkoutRevision` i `includeChanges` na `false`.
**Check again** ponawia sprawdzenie i zeruje zgodę, podobnie jak zmiana puli
lub workspace. Po błędzie aplikacja nie przełącza się samoczynnie na kopiowanie.

W obu wariantach ponowienie tego samego żądania w otwartym podglądzie zachowuje
`clientRequestId`. Można zamknąć arkusz i wrócić do niego później. Gdy stan to **Ready**, a przegląd
gatewaya potwierdzi workspace i połączenie workera, **Use worker** wybiera
przygotowany checkout, także przy domyślnym nowym worktree. Szkic pozostaje
w kompozytorze do wysłania przez użytkownika.

### Zarządzanie pulami na telefonie

**Settings → Workers → Manage pools** pokazuje pule, limity, szacowane
koszty i ostatnie przydziały. **Settings → Projects → projekt → Workspaces
→ Manage pools** zawęża widok do projektu. **Request worker** otwiera
formularz. Dopiero po zatwierdzeniu kopii lub klonu można uruchomić workera.

Na liście widać stan puli, zajęte miejsca, rezerwę, automatyzację i koszt.
Dotknij nazwy puli, aby rozwinąć szczegóły. **View workers** pokazuje
przydziały tej puli. W widoku projektu lista przydziałów dotyczy tylko
tego projektu, a limit miejsc obejmuje całą pulę. W menu **…** znajdziesz
**Edit policy**, a dla pul utworzonych w Canopy również **Test worker**
i **Delete pool**. Aby skonfigurować SSH z listy pul, wybierz projekt
i otwórz **Manage SSH settings**.

Przy braku stawki godzinowej budżet nie ogranicza kosztów nowych uruchomień.
Przed zapisem aktywnej puli sprawdź ostrzeżenie o opłatach obok przycisku
zapisu. W wyłączonej puli włącz **Enable pool** w **Edit policy** przed
wznowieniem zatrzymanego workera.

Zależnie od stanu można anulować przygotowanie, zatrzymać, wznowić lub
usunąć workera. Aplikacja prosi o potwierdzenie i pokazuje skutki operacji.
Usunięcie workera kasuje jego pliki. Zapisz wyniki przed usunięciem.

Wybierz **Add worker pool**. Z widoku projektu kreator wstępnie wybiera
ten projekt. Dostęp do wszystkich projektów obejmuje też przyszłe projekty.
Wybierz [środowisko i przygotowany obraz](worker-pools.md#dodanie-puli-w-canopy),
sprawdź [połączenie workera](worker-pools.md#połączenie-workera), limit czasu i politykę.
Przy tworzeniu puli kreator wybiera jedyny zgodny profil, jeśli taki istnieje.
Gdy brakuje profilu lub adresu, zapisz wyłączoną pulę i uzupełnij dane
w **Edit pool** przed testem lub włączeniem.

Status (2026-12-27, kod źródłowy). W aktualnym gatewayu wszystkie środowiska
z kreatora mają wbudowane sterowniki. Przy [EC2 i Hetznerze](worker-pool-cloud.md)
kreator domyślnie proponuje Ubuntu 24.04 x64 z płatnym publicznym IPv4.
Podaj klucze AWS albo token projektu Hetznera i sprawdź rozmiar, lokalizację
oraz szacowaną stawkę. Gateway zestawia tunel SSH ze swojego adresu IPv4.
Pozostaw go uruchomionego. **Private network** wymaga programu operatora.
Zapisane pule zachowują swój tryb.

W pozostałych trybach w kroku **Worker connection → Connection** wybierz sposób połączenia z gatewayem.

- **Automatic** to domyślny wybór dla nowej puli. Lokalny Docker preferuje
  bezpośrednią trasę do hosta. Gdy jej brakuje oraz dla zdalnych środowisk Canopy
  wybiera Tailscale, jeśli właściciel zapisał klienta OAuth. Bez klienta OAuth
  Canopy wybiera połączenie bezpośrednie.
  **Review** pokazuje wybraną trasę. Gateway ustala ją przy zapisie puli.
- **Tailscale** dołącza workera do sieci na czas pracy i dobiera adres oraz odcisk
  certyfikatu gatewaya. Umieść `tailscale` i `tailscaled` w obrazie lub migawce
  razem z workerem Canopy i CLI agenta. W Boat **Automatic** Canopy instaluje je samodzielnie.
- **Direct** pozwala wpisać adres HTTPS i odcisk certyfikatu bez konfigurowania
  Tailscale. Zmiana adresu resetuje odcisk. Starsze pule z ręcznym adresem zachowują
  ten tryb. Na starszym gatewayu kreator pokazuje tylko pola połączenia bezpośredniego.

Połącz gateway z Tailscale i zezwól na tę sieć w **Settings → Network access**.
W **Manage pools** lub w kroku **Worker connection** wybierz **Set up Tailscale**.
Dotknij **Open Tailscale admin console** i utwórz klienta OAuth z prawem
zapisu `auth_keys` dla `tag:canopy-worker`. Ogranicz dostęp tagu
do portu gatewaya. Wklej sekret klienta i wybierz **Check and save**.
Gateway sprawdza dostęp OAuth i zapisuje sekret w postaci zaszyfrowanej.
Telefon otrzymuje tylko rewizję ustawienia. Zapis obowiązuje także po anulowaniu
kreatora. W **Manage Tailscale** możesz zastąpić sekret albo potwierdzić jego
usunięcie. Najpierw przestaw pule korzystające z Tailscale na **Direct**,
inaczej gateway odmówi usunięcia sekretu.

Po wybraniu Boat w **Machine setup** wybierz **Automatic** lub **Saved snapshot**.
W trybie automatycznym [Canopy przygotowuje wzorzec](worker-pool-drivers.md#boat)
i tworzy z niego kopie. Pierwszy worker wymaga dwóch startów w Boat.
Starszy gateway obsługuje tylko zapisaną migawkę.

W kroku **Infrastructure** dla Dockera wybierz **Docker host**. Obraz musi
być dostępny na wybranym hoście. Starsze gatewaye nie pokazują wyboru
i korzystają z własnego silnika. Na gatewayu z Windows dostępne są
tylko dwie pierwsze opcje.

- **Gateway** korzysta z silnika Dockera skonfigurowanego na gatewayu.
- **Existing worker** korzysta ze stałego workera właściciela. Możesz
  zapisać pulę, gdy worker jest offline. Połącz go przed sprawdzeniem
  dostępu i uruchomieniem workera z puli.
- **Remote via SSH** wymaga adresu, portu (domyślnie 22), użytkownika,
  zweryfikowanego odcisku klucza hosta w formacie OpenSSH `SHA256:…`
  i niezaszyfrowanego klucza prywatnego OpenSSH lub PEM. Klonowanie
  projektu przez SSH wymaga osobnego połączenia.
- **Remote via TLS** wymaga adresu, portu (domyślnie 2376), certyfikatu
  CA oraz certyfikatu i klucza prywatnego klienta w formacie PEM.

Jako adres podaj nazwę DNS, IPv4 lub IPv6 bez nawiasów i portu.
Przy edycji nieużywanej puli zmiana trybu, adresu, portu, użytkownika,
odcisku lub certyfikatu CA wymaga ponownego podania poświadczeń.
Zmiana trybu usuwa dane wklejone w kreatorze. Zapis po przełączeniu
na **Gateway** lub **Existing worker** usuwa zapisane poświadczenia hosta.
Sprawdź host na liście pul, w podsumowaniu i przed potwierdzeniem
testu lub przygotowania workera.

- Gateway zwraca jedynie nazwy zapisanych poświadczeń. Przy edycji pozostaw
  pole puste, aby zachować wartość przy niezmienionym połączeniu.
  Wielowierszowe dane, np. certyfikat CA,
  wklej przyciskiem z systemowego schowka. Usuń je później ze schowka.
  Zmiana dostawcy w kreatorze usuwa wprowadzone ustawienia tego dostawcy.
- W podsumowaniu **Check connection** sprawdza dostęp bez uruchamiania maszyny.
  Nowa pula pozostaje wyłączona. **Test worker** po potwierdzeniu uruchamia
  maszynę z kluczem i sekretami profilu, bez projektu. Test może kosztować
  również w wyłączonej puli. Wynik pozytywny wymaga usunięcia maszyny.
- W **Edit policy** włącz pulę, ustaw liczbę workerów, rezerwę, bezczynność,
  zwrot wyników, retencję i budżet miesięczny w USD. Dodatnia rezerwa może
  uruchomić maszyny od razu po włączeniu puli. Zero w budżecie znosi limit.
  Przy zerowej stawce gateway nie oszacuje kosztów pracy.
- W **Pool access** zaznacz **Allow automation**. W kroku **Automation** określ
  boty, tryb potwierdzania, dostęp agentów, źródło kodu i limit na zadanie.
  Przy SSH wpisz dokładne nazwy dozwolonych gałęzi. **Manage SSH settings**
  pozwala ustawić połączenie wybranego projektu bez zamykania kreatora.
  Zapis SSH dotyczy wszystkich pul projektu i pozostaje ważny także po
  anulowaniu tworzenia puli. Zasady automatyzacji możesz później
  zmienić w **Edit policy**. [Uprawnienia i koszty](worker-pools.md#delegowanie-pracy)
- Przed **Edit pool** lub **Delete pool** wyzeruj rezerwę, zakończ oczekujące
  żądania, odbierz wyniki i usuń także zatrzymane maszyny. Zmiana dostawcy lub
  identyfikatora wymaga nowej puli. Jeśli konfiguracja zmieniła się na innym
  urządzeniu, odśwież listę i ponownie otwórz edytor. W przypadku
  [szablonów operatora](worker-pool-templates.md) można edytować samą politykę.

Na telefonie **Pool settings** pokazuje, kto może zlecać uruchomienia,
czy boty pytają o zgodę i jak pula pobiera projekt. Wyłączenie dostępu
zarówno botom, jak i agentom wyłącza automatyczne żądania. Dla puli
z włączoną automatyzacją bez osobnych zasad obowiązuje kopia bieżącego
commita. Agenci mogą zlecać uruchomienia, a boty pytają o zgodę, chyba
że mają **Full access**.

Przydział pokazuje nazwę bota lub tytuł wątku agenta. Jeśli nazwa albo
tytuł są niedostępne, telefon pokazuje identyfikator. Przy klonie przez SSH
widać też gałąź wybraną do zadania i skrót commita. Szacunek dla zadania
obejmuje wszystkie uruchomienia tego workera. Miesięczny budżet jest wspólny
dla puli.

Przed **Resume worker** sprawdź kwotę potrzebną na kolejny pełny czas pracy.
Przy ręcznym wznowieniu zadania przez właściciela obowiązuje aktualny dodatni
limit zadania, nawet po zmianie uprawnień. Gdy w zasadach nie ma limitu albo
wynosi on zero, pozostaje limit zapisany przy przydziale. Poprzednie
uruchomienia nadal wliczają się do limitu.

Telefon sprawdza metody w `GetClientCapabilities` i współdzieli odczyt
`ListWorkerPools` w obrębie sesji. Otwarty arkusz odświeża stany przejściowe
na pierwszym planie. Błąd zatrzymuje odświeżanie do ręcznego ponowienia.

## Playful mode

Przełącznik **Settings → Appearance → Interface → Playful mode** jest domyślnie
włączony. Aplikacja czeka na odczyt preferencji urządzenia przed pokazaniem efektów,
więc po wyłączeniu trybu nie pojawiają się one przy następnym starcie.
**Reset appearance** ponownie włącza tryb. Obowiązują
[wspólne reguły losowania i przerw](ui-api.md#playful-mode). Czasy przerw
pozostają w pamięci bieżącej sesji, bez zapisu na dysk przy pisaniu.

**MCP** przy tytule na liście, w nagłówku i w przełączniku kart wskazuje
wątek utworzony przez klienta MCP. **Via MCP** oznacza pojedynczą wiadomość,
także w kolejce lub w trakcie dostarczania do bieżącej tury. Dotknięcie
wyróżnionego skrótu pokazuje instrukcję zapisaną przez gateway.

Przy wysyłce z kompozytora lub po dotknięciu propozycji odpowiedzi aplikacja
przekazuje stan przełącznika razem z tekstem. Na aktywnym przycisku propozycji
skróty mają kolory i podkreślenie. Dotknięcie skrótu wysyła całą propozycję.
Do czasu odczytu ustawień pomija wskazówki. `swarm it` i `zerg it` proszą
o pracę równoległą, `orchestrate` o delegowanie i nadzór, `ultrathink` o ocenę
założeń i alternatyw, a `megacook` o dokładną analizę i weryfikację.
Dotknięcie podkreślonej frazy otwiera **Agent instruction**. Nagłówek zawiera
nazwę skrótu i jego ikonę. Przy dużym tekście można przewijać samą instrukcję
bez przesuwania nagłówka i przycisku zamykania. Podgląd korzysta
z [tych samych reguł i tekstów co gateway](ui-api.md#wskazówki-dla-agenta).
Nie zmienia treści pola ani bąbelka. Ponowienie wysyła zapisane żądanie z tym
samym ustawieniem. Ograniczenie ruchu zachowuje podkreślenie i podgląd.

W dymku wysłanej wiadomości skrót zachowuje kolory i podkreślenie bez animacji.
Dotknięcie dowolnej części skrótu otwiera **Agent instruction** przy dotkniętym
wierszu. Przytrzymanie nadal otwiera menu wiadomości. Po ponownym otwarciu rozmowy
telefon korzysta z [pozycji i instrukcji zapisanych przy wysyłce](ui-api.md#wskazówki-dla-agenta).
Dotyczy to też wiadomości dopisanych do trwającej tury. Zmiana ustawienia
na telefonie nie zmienia wyróżnień w historii.

Po zmianie modelu, rozwidleniu wątku, cofnięciu zmian lub wysłaniu polecenia
`!git commit` kompozytor może pokazać krótki cytat z ikoną czynności.
Przy wzroście liczby pracujących subagentów cytat towarzyszy licznikowi
w nagłówku panelu. Dotknięcie **Tokens** w widoku kosztów może wywołać
cytat obok sumy tokenów. **Back to work** rozwija puste pole i ustawia
w nim fokus. Przy skali tekstu powyżej 125% pole zachowuje zwykłą podpowiedź.

W rozwiniętym polu aplikacja wyróżnia pierwsze trzy trafienia i pierwsze
wystąpienie każdego pozostałego skrótu. Przy `ultrathink`, `think harder` i ich [wariantach](ui-api.md#playful-mode)
fala kropek zapala żarówkę. Wszystkie elementy animacji poruszają się przez
około sekundę na jednym zegarze wątku interfejsu.
Potem pozostaje tylko nieruchoma poświata. Systemowe ograniczenie ruchu
wyłącza oba efekty również podczas pisania.

## Szkice i kompozytor

Nowy wątek, ekran przygotowania i otwarty wątek mają wspólną obudowę
kompozytora. Przygotowanie pokazuje tę samą zwartą wersję co otwarty wątek
z pustym polem **Message**. W nowym i otwartym wątku pole zaczyna od jednego
wiersza (44 dp). Pod nim są pasek narzędzi i wiersz z **Review access**
(po 48 dp). W spoczynku obok **Review access** widać workera i ewentualną
gałąź worktree. W otwartym wątku dotknięcie nazwy workera otwiera szczegóły
wątku. Czytnik ekranu odczytuje pełne nazwy.

W otwartym wątku podczas pisania miejsce nazwy workera i gałęzi zajmują
skróty `@`, `#`, `/` i `$`. Skrót `!` pojawia się tylko w pustym szkicu bez profilu
Sandbox. Na wąskim ekranie listę można przewinąć w poziomie. Czytnik ekranu
podaje nazwy działań. Sugestie otwierają się nad kompozytorem. Nazwa workera
wraca po utracie fokusu, przy poleceniu powłoki i podczas wysyłania.
Bot zachowuje własne pole, a formularz wątku bocznego udostępnia wyszukiwanie
odnośników przez menu załączników.

Kompozytor **New thread** jest zakotwiczony u dołu okna. Pole **Describe a task**
ma pod sobą pasek z przyciskiem załączników, pigułką modelu i strzałką wysyłania
(etykieta dostępności **Send to agent**). W pustym szkicu z obsługą głosu miejsce
strzałki zajmuje mikrofon. Pigułka pokazuje model, dostępny dla niego poziom
rozumowania i ikonę uprawnień. Ustawienie **Tips and examples** nie zmienia
rozmieszczenia tych kontrolek. Kapsuła projektu znajduje się w nagłówku.
Wiersz poniżej pola mieści przycisk **Workspace and branch** z nazwą workera
i gałęzi. Gdy wątek korzysta z nowego lub istniejącego worktree, przy gałęzi
pojawia się ikona worktree. Długie nazwy gałęzi skracają się od środka, a etykieta
dostępności zachowuje pełną wartość. W spoczynku nad polem widać aktywną rolę i doradcę.
Pasek skrótów zajmuje to samo miejsce nad dokiem przed pisaniem i podczas pisania.
Wiersz środowiska jest dostępny również podczas pisania. Sugestie przykrywają skróty na czas wyboru. Skrót polecenia powłoki
jest dostępny przy pustym szkicu bez załączników, wzmianek i cytatów.

W nowym i otwartym wątku **Review access** pokazuje w osobnych sekcjach
uprawnienia, miejsce pracy, model i konta narzędzi. Przy **Full access** lista
wyjaśnia dostęp do plików, poleceń, sieci i przyznanych narzędzi. Agenci ACP
zachowują opis właściwy dla danego trybu. Ostrzeżenie o poleceniu powłoki
pojawia się przed uprawnieniami. Gdy uprawnienia trwającej i następnej tury
się różnią, panel rozdziela je na **Steer** i **Next turn**.

Ostatni odczyt Git jest współdzielony w sesji dla tego samego workspace'u,
workera i katalogu. Otwarcie kompozytora lub menu **Workspace and branch**
sprawdza go w tle. Przy pierwszym odczycie w znanym repozytorium pole gałęzi
pokazuje szkielet, a wysyłka czeka na wynik. Wcześniej aplikacja może znać HEAD
z istniejącego wątku w tym katalogu. Zapis ustawień worktree na telefonie usuwa
poprzedni odczyt z pamięci. Przy niedostępnym workerze odczytane wcześniej opcje
Git pozostają widoczne bez możliwości zmiany. Projekt i worker nadal mają własne
selektory. Jeśli wybrane worktree zniknie z listy, przed wysłaniem wybierz inny
workspace.

**Workspace and branch** pozwala przejść do wyboru projektu i workera. Po otwarciu
listy najpierw widać workery online. Zmiana dostępności aktualizuje opis i możliwość
wyboru w miejscu. Lista zmienia kolejność dopiero przy ponownym otwarciu.
Po wyborze workera bez zapisanego odczytu Git szkielet zastępuje listę do czasu
otrzymania danych. Wysokość panelu zależy od miejsca nad klawiaturą i bezpiecznych
marginesów ekranu (do 560 dp). Filtrowanie i zmiana liczby wyników jej nie zmieniają.
Listy gałęzi i worktree korzystają z `SectionList`, która przewija też pola wyboru
i wyszukiwarkę. Tytuł i przycisk zamknięcia pozostają widoczne.

W obsługiwanym repozytorium panel pokazuje **Current checkout**, **New worktree** i, gdy są
dostępne zapisane pozycje, **Worktrees**. Zakładka **Worktrees** pokazuje listę,
a wybór katalogu wymaga dotknięcia wiersza. Dla nowego worktree wybór lokalnej
lub zdalnej gałęzi bazowej zamyka menu. Dla bieżącego checkoutu i istniejącego
worktree **Switch branch** otwiera osobny selektor. Po wyborze worktree przycisk
pozostaje w stopce, niezależnie od długości listy. Powrót z listy prowadzi do
**Workspace and branch**. Wybór gałęzi zamyka listę przed zmianą checkoutu.
Przy lokalnych zmianach aplikacja prosi o zgodę na ich odłożenie i przywrócenie
na docelowej gałęzi. Wysyłka czeka na zakończenie przełączania.
[Przełączanie gałęzi i wymagania](worktrees.md#kompozytor-nowego-wątku)

Koło zębate obok modelu otwiera **Advanced options** z wybranym modelem
i dostępnymi ustawieniami roli i doradcy.
Po zamknięciu zagnieżdżonego wyboru wraca się do tego samego panelu. Przy aktywnym
doradcy można zmienić jego wysiłek i automatyczny przegląd. Gdy rola wymaga
innego modelu lub wysiłku, selektor roli kieruje do odpowiedniego wyboru.
Przy braku opcji dodatkowych przycisk **Advanced options** znika.

Po jawnym zapisaniu domyślnego trybu uprawnień w istniejącym wątku kolejna wiadomość
bez własnego wyboru w szkicu dziedziczy tryb w chwili startu tury. Historia wcześniejszych
tur zachowuje ich uprawnienia.

W nowym, otwartym i bocznym wątku pigułka modelu otwiera **Model and permissions**.
Wyszukiwarka, zakładki instancji i lista modeli przewijają się razem. Wybór modelu
aktualizuje ustawienia bez zamykania menu. W stopce można zmienić poziom rozumowania
suwakiem lub przywrócić domyślną wartość. Na niskich ekranach pod suwakiem widać
nazwę wybranego poziomu. **Permissions** i **Speed** otwierają osobne listy nad
menu modelu. Po wybraniu **Full access** aplikacja prosi o potwierdzenie.
W wątku z przypisanym profilem sandboxa można tylko odczytać nazwę profilu.

W otwartym wątku pasek narzędzi rezerwuje szerokość dla największego wariantu
przycisku wysyłki. Ikona na pigułce modelu wskazuje przyspieszony tryb.
Lista **Speed** pokazuje tryby dostępne dla wybranego modelu i konta na workerze. `Default` dziedziczy ustawienie
wątku lub dostawcy, a `Standard` jawnie wybiera zwykłą szybkość (`default`).
Zmiana modelu usuwa nieobsługiwany przyspieszony wybór; zmiana instancji nowego
wątku rozpoczyna wybór szybkości od `Default`. Wybór trafia do tworzenia wątku
i wysyłki tury oraz odtwarza się z ostatniej tury użytkownika. Szkic lokalny,
przekazanie między urządzeniami i kopia do zamiany szkiców zachowują szybkość.
Ustawienia modelu bota korzystają z tego samego menu i zapisują szybkość
w konfiguracji bota. Gdy konto przestaje udostępniać wybraną szybkość,
kontrolka pozostaje dostępna dla skonfigurowanego wątku lub bota: oferuje
`Default` i `Standard`, bez niedostępnych trybów, aby umożliwić powrót
do zwykłej szybkości. Tryby przyspieszone mają jedną błyskawicę, a `ultrafast`
jeden glif SVG podwójnego pioruna; `Standard` i zwykłe ustawienie domyślne mają neutralny zegar. Ikony mają
stały slot, a tekst i etykieta dostępności zachowują nazwę szybkości. Wyzwalacz
pokazuje również efektywną szybkość odziedziczoną z wątku przy wyborze `Default`.

Szkice wątków, nowych wątków i wątków bocznych są trwałe po restarcie aplikacji.
Zwykły nowy wątek ma jeden szkic na parowanie. Wysłanie wiąże żądanie z wybranym
workspace'em i zachowuje ten wybór przy odzyskiwaniu wyniku.
Wspólny `usePersistentMessage` rozszerza istniejący `useMessageDraft` i adaptery
załączników/cytatów. Documents zawiera atomowy plik protobuf JSON dla bieżącego
parowania. Przed usunięciem parowania kończymy zapis i zamykamy magazyn, aby późny
callback nie odtworzył danych poprzedniego właściciela. Limity: 100 szkiców, 4 MiB,
30 dni; niedokończony upload wymaga ponownego dodania pliku.

Na iOS aplikacja ustawia `isExcludedFromBackup` na katalogu
`Documents/composer-drafts-v1` przed użyciem magazynu, również gdy katalog pochodzi
z wcześniejszej wersji. Ustawienie dotyczy przyszłych kopii. Na Androidzie
`Paths.document` leży w domenie `file`. Domyślny plugin `expo-secure-store` w SDK 58
generuje reguły dopuszczające wyłącznie domenę `sharedpref` z wykluczeniem
`SecureStore`. Dotyczy to reguł starszego Android Auto Backup oraz obu sekcji
`cloud-backup` i `device-transfer` dla Androida 12+. Lokalna trwałość i synchronizacja
szkiców z wybranym gatewayem mają dotychczasową ścieżkę.

Zakładka `Drafts` z licznikiem na górnej krawędzi kompozytora rozwija zwarty,
niemodalny panel szkiców innych urządzeń dla bieżącego celu. Bez szkiców nie ma
zakładki ani pustej rezerwy. Slot 32 punkty zajmuje tylko widoczna zakładka; panel w portalu przylega
do ramki bez szczeliny i nie zmienia rezerwy osi. Każdy wiersz pokazuje podgląd,
załączniki, urządzenie, względny czas oraz `Discard draft` (×). Kliknięcie wiersza
przejmuje szkic do pustego kompozytora, `Append draft` dopisuje do istniejącej treści; `Replace local
draft` zastępuje ją wyłącznie po jawnym wyborze. Gotowe załączniki zachowują ID.
Przejęcie rezerwuje kompozytor do zapisania wyniku, blokując równoczesną wysyłkę
i odtwarzanie lokalnego szkicu.
Synchronizacja po 1,5 s bez edycji, utrata fokusu, opuszczenie ekranu i przejście w tło
publikują szkic do sparowanego gatewaya. Gdy nie ma zmian do wysłania,
synchronizacja nie odświeża edytora ani nie planuje kolejnej próby.
Nie ma dodatkowego rzędu akcji pod kompozytorem.
Zakładka zastępuje osobny wskaźnik nowszego szkicu; slot komputera pozostaje dostępny.
Źródło czyści niezmienioną kopię, a późniejsze edycje rozwidla i zachowuje.
W nowym wątku taka zmiana identyfikatorów szkicu zachowuje aktywne pole tekstowe,
kursor i wybór projektu. Jeśli po wyczyszczeniu pola użytkownik wznowi pisanie,
spóźnione potwierdzenie usunięcia szkicu nie usuwa nowej treści.
W otwartym wątku zmiana stanu pracy agenta i doczytywanie historii zmieniają
obsługę dotyku bez odłączania pola tekstowego od natywnego widoku.
Jedna subskrypcja
powiadomień działa tylko na pierwszym planie. Sidebar rezerwuje miejsce na `Draft`.
Nierozstrzygnięte wysłanie zachowuje niezmienny request również po restarcie.
Opuszczenie wątku nie anuluje HTTP wysyłki. Wynik czyści trwały szkic także po
nawigacji; po ponownym otwarciu klient sprawdza receipt i przyjęcie wiadomości
przez `GetComposerDraftDelivery`. W czasie aktywnej wysyłki lub jej sprawdzania
banner niepotwierdzonego wysłania i akcje edycji/usunięcia są ukryte.
`Edit draft` przerywa ponawianie i zachowuje treść z nowym ID szkicu oraz wysyłki;
`Discard draft` usuwa lokalną treść. Komunikat uprzedza, że poprzednia wiadomość
mogła już zostać wysłana. Jednoznaczna odmowa, także `Internal` lub konflikt,
odblokowuje edycję. Pozwala to ponownie użyć „Edit from here” i „Swap drafts”.
Wysyłka korzysta z ostatniego zapisu handoffu. Przywrócenie szkicu z wcześniejszej
wersji aktualizuje jego cel w gatewayu przed pierwszą nową wysyłką. Każdy cel ma osobny plik w Documents;
zmiana jednego szkicu nie przepisuje pozostałych. Szczegóły API:
[ui-api.md](ui-api.md#szkice-kompozytora-i-przekazywanie-między-urządzeniami).
Jeśli gateway nie obsługuje RPC szkiców, zwykłe wysyłanie i lokalna trwałość nadal
działają; przekazanie między urządzeniami wymaga jego aktualizacji.

`useMessageDraft.snapshot()` / `restore({value, files, choices?})` udostępnia lokalną
kopię dla odtwarzania wiadomości i zamiany szkiców. Kopia zachowuje wzmianki, cytaty
i ID gotowych załączników, bez własności natywnych podglądów. Przywrócenie zwalnia
poprzednie podglądy, resetuje historię edycji i ustawia kursor na końcu. Odnawia
klucz wysyłki, zachowując bieżącą rewizję gatewaya; blokuje je wysyłanie i uploady.

Zwinięty kompozytor wątku pokazuje ikony z licznikami załączników i rodzajów
wzmianek przed pierwszą, skróconą linią szkicu. W tym widoku cytaty mają
krótkie etykiety w tekście, bez osobnego licznika. Dotknięcie podsumowania lub tekstu
rozwija nakładkę i ustawia fokus w polu. Pełne chipy pozostają zamontowane w zwijanym
obszarze; rezerwa osi czasu nie zależy od ich liczby ani stanu rozwinięcia.

Do lokalnego uruchomienia używamy **development build** Expo, nie Expo Go ani Expo web.
Identyfikatory: iOS `tech.itsol.canopy-remote`, Android `tech.itsol.canopy_remote` (Android nie dopuszcza myślnika w identyfikatorze); scheme: `canopy`.
Konfiguracja: `apps/mobile/app.json`, `app.config.ts`, `eas.json`.

Po OTA lub aktualizacji sklepowej „View changes” w powiadomieniu „Updated to …”
otwiera „What's new” z zakresem poprzedniej i bieżącej wersji bundla. Historia jest lokalna
dla instalacji i pozostaje po zmianie parowania. W Settings → App updates przycisk
„See what's new” otwiera ten sam arkusz. Notatki oraz podgląd notatek dostępnego OTA czytają
wyłącznie statyczny JSON Pages, bez API GitHuba. Implementacja jest wyłącznie JS,
bez nowych modułów, konfiguracji natywnej lub wejść fingerprintu; [updates.md](updates.md#whats-new-po-aktualizacji).
Agregacja zakresu i lista ostatnich wydań sortują nowe tablice przez `sort`,
zachowując kolejność źródłowego indeksu. Nie wymagają `Array.prototype.toSorted`,
którego nie obsługuje Hermes dołączony do bieżącego runtime'u mobilnego.

Natywna nazwa to `Canopy (Nightly)`, `Canopy (Beta)` lub `Canopy` (Stable i Dev).
`app.config.ts` dobiera grafikę kolejno z `CANOPY_CHANNEL`, profilu wydania
`EAS_BUILD_PROFILE` i wersji w `canopy-version.json`. Lokalne `0.0.0-dev` korzysta
z grafik w `/channels/development`. Każdy profil wydania EAS przekazuje własny
`CANOPY_CHANNEL`. Publikacja OTA bez profilu rozpoznaje kanał z przygotowanej
wersji i otrzymuje ten sam fingerprint co odpowiadający jej build natywny.
Expo przekazuje rozpoznany kanał do interfejsu w `extra.canopyChannel`.
Jeśli pole jest puste lub nieznane, interfejs sprawdza kanał zapisany w binarce
przez Expo Updates. Gdy także on nie wskazuje znanego wariantu, aplikacja dobiera
grafikę według wersji działającego bundla.

Na iOS Stable, Beta i Nightly używają [projektów Icon Composer](../design/brand/apple),
tych samych co macOS. Expo przekazuje projekt przez `ios.icon`. Xcode 26 lub nowszy
kompiluje ikonę z wariantami systemowymi oraz reprezentacjami dla starszego iOS.
Dev używa pełnego kafelka PNG 1024 px, który iOS maskuje przy wyświetlaniu.
Android dostaje osobno tło, grafikę pierwszego planu i sylwetkę drzewa dla ikon
tematycznych Androida 13+. Drzewo mieści się w bezpiecznym obszarze masek
launchera. Splash pokazuje je na kolorze kafelka kanału w obu schematach.
Powiadomienia Androida, w tym prywatny podgląd i jego wariant na ekranie blokady,
używają jednobarwnej sylwetki z przezroczystym tłem.
**Nazwa, ikony launchera i splash wymagają nowego buildu natywnego. OTA ich nie zmienia.**
Konfiguracja natywna oraz assety wpływają na fingerprint; stare IPA/APK pozostają ze
starą tożsamością do instalacji nowej binarki. Publiczną konfigurację można sprawdzić
w `apps/mobile` przez `CANOPY_CHANNEL=nightly bunx expo config --type public`.

## Raport Usage

Status (2026-12-03, kod źródłowy). **Breakdown → Activity** pokazuje koszt
i tokeny advisora w osobnym wierszu, gdy gateway zwróci takie zużycie.
[Raport Usage](usage.md)

Status (2026-11-28). Raport Usage animuje cyfry sumy, liczników tokenów, liczby raportów
z niepełnym kosztem i wartości w podziale Activity. W nawigacji animują się liczniki
pracy i nieprzeczytanych wiadomości, a w App updates procent pobrania aktualizacji.
Systemowe ograniczenie ruchu wyłącza przejścia cyfr.

Ikona tabeli obok Settings w stopce nawigacji otwiera osobny ekran **Usage**.
Raport pokazuje koszt i liczbę tokenów dla dzisiaj lub ostatnich 7, 30 albo
90 dni kalendarzowych UTC. Można wybrać dostawcę i przełączyć podział według
dostawcy, modelu, dnia lub żądanej szybkości oraz według aktywności lub bota,
jeśli gateway zwraca te podziały. Gdy raport zawiera podział według workera,
**Breakdown** domyślnie pokazuje **Worker**. Każdy wiersz podaje koszt lub liczbę
tokenów workera, który wykonał pracę. **Unknown worker** obejmuje zużycie bez
zachowanego przypisania. Przy starszym gatewayu domyślną opcją pozostaje **Provider**.
Sekcja **Recording gateways** pokazuje stan i początek rejestrowania danych
przez każdy gateway. Podsumowanie kosztu podaje liczbę raportów bez kompletnego
kosztu. Raport wyświetla kwoty bez dopisku o częściowym pokryciu, a brak znanej
kwoty oznacza jako **Unknown**.

Między podsumowaniem a podziałem raportu wykres **Daily trend** pokazuje
osobną linię dla każdego dostawcy. Początkowo zaznaczony jest ostatni dzień.
Dotknięcie wykresu lub użycie strzałek wybiera dzień i pokazuje jego sumę oraz
wartości poszczególnych dostawców. Brak znanego kosztu powoduje przerwę w linii.

Telefon pobiera raport przez `GetUsageStats` po otwarciu ekranu, zmianie filtrów
lub ręcznym odświeżeniu. Podczas ręcznego odświeżania tego samego raportu poprzednie
wartości pozostają widoczne do nadejścia odpowiedzi. Przerywa odczyt po opuszczeniu ekranu lub przejściu
aplikacji w tło. Gdy gateway nie obsługuje metody, ekran wskazuje konieczność
aktualizacji gatewaya i pozwala ponownie sprawdzić dostępność. Błąd połączenia
pokazuje akcję ponowienia. Starsza wersja API statystyk pokazuje tylko kompletne
kwoty zgłoszone przez dostawcę. Szczegóły rozliczania opisuje [usage.md](usage.md).

## Statystyki aktywności

Status (2026-12-04, kod źródłowy). Na ekranie **Activity** cyfry sum,
aktywnych dni i najdłuższej serii pojawiają się z animacją jak w **Usage**.
Po odświeżeniu animują się zmienione cyfry. Systemowe ograniczenie ruchu
wyłącza te animacje.

Ikona kalendarza obok **Usage** otwiera ekran **Activity**. Pokazuje sumy tur,
wątków, profili agentów, subagentów i wiadomości oraz liczbę aktywnych dni
i najdłuższą serię. Statyczna mozaika przedstawia liczbę rozpoczętych tur
w poszczególnych dniach UTC. Dwa pasy tygodni obejmują cały okres raportu,
tak jak pionowa karta PNG w webie i Desktopie.

Telefon pobiera dane właściciela z bieżącego gatewaya przez `GetOwnerActivity`.
Przycisk w nagłówku ponawia odczyt. Jeśli gateway nie obsługuje raportu,
ekran wskazuje potrzebę aktualizacji. [Zakres i sposób liczenia](usage.md#statystyki-aktywności)

## Podgląd automatyzacji i limity kont

W prywatnym czacie bota nad polem wiadomości pojawia się jeden pasek.
Dla Browser i Device widać go po potwierdzeniu aktywności. Dla zadania Desktop
już przed pierwszym obrazem widać **Working on** i nazwę komputera.
Gdy bieżące wywołanie wskazuje aplikację, nad nazwą komputera pojawia się
np. **Using Brave**.

Przy bezpośredniej obsłudze narzędzi pasek widać również po wyłączeniu modułu Threads.
Przy pracy w osobnej przeglądarce pokazuje **Agent Browser**, a przy obsłudze
urządzenia jego nazwę. Poniżej widać komputer, który udostępnia narzędzie.
Podgląd można rozwinąć po wskazaniu celu. Przycisk **Stop reply**
przy polu wiadomości zatrzymuje całą odpowiedź bota i kończy dostęp w tej turze.
Na pełnym ekranie ten sam przycisk jest dostępny w nagłówku.
Telefon otwiera strumień PNG dopiero po rozwinięciu paska, podając identyfikatory
bota i jego tury. Nie subskrybuje wątku ani nie wysyła potwierdzeń klatek.
Zmiana narzędzia, aplikacji lub urządzenia usuwa poprzedni obraz.
W podglądzie bota nie można sterować urządzeniem ani przejąć przeglądarki.
Przejęcie przeglądarki pozostaje dostępne w zadaniach prowadzonych przez wątek.

W zadaniu przekazanym do wątku nazwa aplikacji znika po zakończeniu wywołania,
nawet jeśli pozostał ostatni obraz.

- Dotknij paska, aby zobaczyć obraz. Przy zadaniu w wątku zobaczysz też tytuł i **Open thread**.
  Ponowne dotknięcie paska lub otwarcie klawiatury zwija podgląd i zatrzymuje
  przesyłanie obrazu. Agent nadal pracuje.
- Dotknij obrazu lub wybierz **Open full screen**, aby przejść na pełny ekran.
  Dotknij obrazu dwukrotnie lub rozsuń palce, aby przybliżyć szczegóły.
  Przesuń obraz jednym palcem.
  Gesty działają tylko na telefonie. **Exit full screen** przywraca miniaturę.
- Przy kilku zadaniach dotknij licznika ze strzałką (**Show next task**).
  Kolejne zadanie pojawi się ze zwiniętym podglądem.
- **Stop task** zatrzymuje wyłącznie wybraną turę Desktop w wątku. Działa również
  przy zwiniętym podglądzie. **Stop reply** zatrzymuje odpowiedź bota.

W **Bot details → Delegated threads** zadania Desktop pokazują nazwę
komputera w miejscu projektu, także po zakończeniu.

Telefon pokazuje do czterech zadań z bieżącej rozmowy. Dopiero
po rozwinięciu [podglądu](automation-tools.md#automatyczny-mini-preview)
otwiera jeden strumień obrazu dla dopuszczonego wywołania i jego workera.

W wątku [automatyczny podgląd](automation-tools.md#automatyczny-mini-preview)
korzysta z istniejącej subskrypcji osi czasu i pojawia się w pływającym oknie.
Przeciągnij je jednym palcem. Zmień rozmiar dwoma palcami lub przyciskiem
**Enlarge preview** / **Shrink preview**. **Minimize preview** zatrzymuje
przesyłanie obrazu, a **Restore preview** przywraca podgląd. Gesty w oknie
nie wysyłają poleceń do aplikacji agenta.

Dla zadań w wątku miniatura ogranicza potwierdzenia do 10 klatek/s. Na pełnym ekranie i w powiększonym
oknie telefon przyjmuje do 60 klatek/s bez otwierania drugiej subskrypcji. Desktop pokazuje okno
potwierdzone przez workera albo obraz zwrócony agentowi. **Last view**
oznacza zachowany zrzut po zakończeniu wywołania. Przejęcie przeglądarki
przez właściciela wstrzymuje jej podgląd. Zmiana źródła, ukrycie rozmowy,
rozłączenie lub koniec tury usuwają poprzedni obraz. Po powrocie do rozmowy
gateway może potwierdzić bieżące źródło także w przerwie do 15 sekund
po ostatniej akcji. W czacie bota telefon pobiera obraz dopiero po rozwinięciu paska.

`Open preview` obok Files otwiera natywny pełnoekranowy Preview. Browser, Desktop i Device
korzystają z `WatchAgentPreview` i `SendAgentPreviewInput` przez ten sam Connect
z przypiętym TLS co pozostałe odczyty aplikacji. Telefon nie dostaje adresu ani
portu narzędzia na workerze. Gateway nadal sprawdza właściciela wątku, grant,
stan archiwizacji i bieżące łącze workera.

W pytaniu **Browser control** i na karcie bota **Take control** otwiera tę samą
sesję przeglądarki. Aplikacja sprawdza, czy prośba z historii bota nadal czeka
na odpowiedź w powiązanym wątku. Przed przejęciem można ją odrzucić przez
**Dismiss request**. Obraz i sterowanie pojawiają się dopiero po potwierdzeniu
identyfikatora prośby przez workera. Telefon pokazuje adres witryny bez ścieżki
i parametrów. W tym trybie nie ma zgłaszania błędów ze zrzutem, a tekst wpisany
na telefonie pozostaje poza czatem i lokalnymi szkicami.

Przejmuj przeglądarkę tylko na zaufanym workerze. Canopy wstrzymuje narzędzia
Browser. W wątku projektu agent może nadal wykonywać polecenia powłoki.
Po zamknięciu podglądu lub utracie połączenia narzędzia Browser pozostają
wstrzymane. Otwórz ponownie prośbę,
dokończ lub wyczyść prywatne formularze i wybierz **Return control**.
Jeśli w polach zostały prywatne dane lub worker nie może tego sprawdzić,
zwrot zostaje zablokowany (`return-blocked`). Właściciel nadal steruje
przeglądarką w tym samym podglądzie. Sprawdź formularze we wszystkich
kartach, dokończ je lub wyczyść. Zbędną kartę możesz zamknąć przez
**Choose browser tab → Close tab** przy jej nazwie. W zwykłym podglądzie
ta sama akcja jest na liście **Preview source**. Ostatnia karta pozostaje
otwarta. Aby oddać sterowanie, sprawdź aktywną stronę i ponownie wybierz
**Return control**.

Jeśli worker utracił filtry prywatnego tekstu, telefon blokuje **Return control**.
Właściciel nadal może sprawdzić stronę i zapisać pracę przed
[resetem przeglądarki](#resetowanie-przeglądarki-wątku).

Po zwrocie narzędzia Browser udostępniają agentowi przefiltrowany tekst
widoczny na stronie. W tej samej witrynie agent może otwierać widoczne linki,
klikać przyciski i wypełniać pola, które nie wymagają prywatnych danych.
Może ponownie poprosić właściciela o przejęcie przeglądarki do wypełnienia
prywatnego formularza, rozwiązania CAPTCHA lub zapłaty. Płatność wykonuje
właściciel. Zwrot sterowania nie potwierdza płatności.

Jeśli otworzysz przeglądarkę z karty prośby, gateway odpowie na pytanie,
gdy worker potwierdzi zwrot.
Ręczne przejęcie i zwrot w **Preview** pozwalają odzyskać kontrolę także po
zamknięciu prośby i nie odpowiadają na pytania.

Wszystkie trzy narzędzia — `agent-browser`, `agent-desktop` i `agent-device` —
korzystają z tego samego pełnego ekranu, belki zamknięcia i ukrywania kontrolek.
Powiększenie podglądu jest dostępne niezależnie od wybranego narzędzia i celu.

Preview wybiera kartę przeglądarki, okno lub urządzenie. Obraz zachowuje proporcje
i dopasowuje się do wolnego miejsca. Gest dwoma palcami powiększa obraz wokół ich
środka i przesuwa go w granicach podglądu. Do końca tego gestu dotyk pozostaje
lokalny, również po oderwaniu jednego palca. Domyślnie stuknięcie jednym palcem
wysyła kliknięcie, a przesunięcie wysyła przeciągnięcie. Współrzędne uwzględniają
powiększenie i przesunięcie obrazu. Margines wokół obrazu nie wysyła kliknięć.
`Inspect preview` pozwala przesuwać powiększony obraz jednym palcem i przełączać
powiększenie podwójnym stuknięciem. `Control app` przywraca sterowanie dotykiem
z zachowaniem powiększenia. Przełącznik działa też przy ukrytych kontrolkach.
Czytnik ekranu udostępnia powiększenie, pomniejszenie i powrót do dopasowania.
Zmiana narzędzia lub celu przywraca dopasowanie.

Dolny pasek udostępnia nawigację właściwą dla danego źródła i `Type text`. Przycisk
źródła otwiera menu z wyborem Browser/Desktop/Device oraz kartą, oknem lub
urządzeniem. W Browser adres otwiera pole edycji, a obok znajduje się `Reload page`.
`More controls` udostępnia klawisze Enter/Escape i dodatkowe akcje urządzenia.
Browser i Desktop mają przewijanie bezpośrednio na pasku.
Na szerokim, niskim ekranie pasek mieści się w jednym wierszu.
Podczas edycji jeden wiersz z polem i akcją zastępuje pasek i podąża za klawiaturą.
Obrócenie telefonu zmienia układ Preview i otwartego menu. Zachowuje bieżący
cel, transmisję oraz powiększenie. Systemowa blokada orientacji nadal obowiązuje.

Belka nad obrazem zawiera status, `Close preview`, przełącznik inspekcji oraz
`Hide preview toolbar` / `Show preview toolbar`. Ukrycie paska oddaje miejsce
obrazowi, zachowując subskrypcję, cel i szkice edycji. Wybór źródła działa
również przed pierwszą klatką i przy błędzie. Akcje zdalne uaktywniają się po
połączeniu. Krótkie komunikaty pojawiają się w obrębie obrazu i nie zmieniają
jego rozmiaru. Znikają od razu, także przy zamknięciu Preview. Błąd i szczegóły
przewijają się wewnątrz tego samego obszaru.

Telefon wyświetla ostatni poprawnie wczytany obraz, dopóki kolejna klatka tego samego
celu nie jest gotowa. W tym czasie do dekodowania czeka tylko najnowsza otrzymana
klatka. Kursor i wymiary dotyku odpowiadają wyświetlonemu obrazowi. Pierwsza
lista kart Browser może nadać wyświetlanej stronie identyfikator już po nadejściu
obrazu. Zmiana znanej karty lub celu usuwa obraz i przywraca dopasowanie.

Natywny moduł z przypiętym certyfikatem oddziela obrazy od synchronizacji.
Potwierdzenia i wejście użytkownika mają trzeci kanał. Android używa osobnych
pul OkHttp i dyspozytorów z limitem 4 żądań obrazu oraz 8 żądań sterujących.
iOS rozdziela `URLSession` według odcisku certyfikatu i rodzaju ruchu.
Kolejka delegata iOS oraz most do JavaScript pozostają wspólne.
Zmiana wymaga nowej kompilacji natywnej aplikacji.

Pełny Preview odbiera do 60 klatek/s. W obu trybach aplikacja wysyła
`AckAgentPreview` po przyjęciu klatki do wyświetlenia lub jej świadomym
pominięciu. Dzięki temu następna klatka może być przesyłana podczas dekodowania
poprzedniej. Edytor zgłoszeń wstrzymuje potwierdzenie kolejnej klatki do czasu
anulowania edycji lub zmiany celu. Metadane i cofnięcie dostępu nadal docierają.

Subskrypcja kończy się po zamknięciu Preview, zmianie zakresu, utracie dostępu lub przejściu
aplikacji w tło. Zmiana typu połączenia, powrót sieci lub ręczne ponowienie
połączenia otwierają nowy strumień. Sama zmiana dostępności publicznego internetu
pozwala wznowić podgląd po błędzie, a działający podgląd zachowuje połączenie.
Kolejka wejścia ma ograniczone partie, wykonuje je sekwencyjnie
i nie odtwarza ich po zerwaniu łącza. Retry preview otwiera nową subskrypcję.
Instalację i granty narzędzi ustawia się w Settings → Workers na web/desktop.
W webie i Desktopie miniatura znajduje się pod podsumowaniem wątku.
Na telefonie pływające okno służy do obserwacji. Interaktywny podgląd wątku
otwiera się ręcznie na pełnym ekranie bez zmiany wymiarów viewportu.

Wskaźniki limitów w sidebarze mają 40 dp w stałym slocie 56 dp; nadejście odczytu
nie przesuwa przycisków stopki. W wąskiej stopce licznik workerów i tekst stanu
połączenia są dostępne dla czytnika ekranu, a widoczne pozostają ikona i kropka.
Panel **Provider limits** otwiera się przy wskaźnikach w stopce. Zachowuje
kompaktowy tekst zgodny z preferencjami fontu i rozmiaru interfejsu oraz zawijanie statusów i resetu. Segmenty kont mają
statyczne etykiety dla czytnika ekranu z numerem konta i pozostałym limitem.
[Stany i proporcje pasków](provider-accounts.md#limity-planu-i-dodatkowe-użycie). Konta proxy pokazują
pace i steady-use target tak jak web. Limit osiągnięty oznacza 0% pozostałego
limitu również bez liczby użytego procentu.

### Resetowanie przeglądarki wątku

Po restarcie workera agent może sam wznowić odczyt wcześniej oddanej
przeglądarki, jeśli worker potwierdzi zgodność strony i odtworzy filtry.
Reset przydaje się, gdy nie można bezpiecznie odzyskać dostępu.

W lokalnym wątku otwórz **Open preview → Browser → Take control**.
Możesz też wrócić do prośby **Browser control** w wątku lub czacie bota.
Po przejęciu lub nieudanej próbie telefon pyta workera o możliwość resetu.
**Reset browser** pojawia się tylko po potwierdzeniu blokady przez workera.
Jeśli po utracie filtrów reset jest niedostępny, sprawdź połączenie z workerem
i wybierz **Check again**. Podgląd pozostanie otwarty.

Jeśli widzisz stronę, zapisz pracę przed potwierdzeniem. Reset zamyka wszystkie
karty tej sesji i usuwa niezapisane zmiany. Nie oddaje sterowania agentowi
i nie odpowiada na prośbę. Po komunikacie **Browser reset** zamknij podgląd.
Oczekującą prośbę możesz odrzucić przez **Dismiss request**. Poproś agenta
o otwarcie nowej przeglądarki.

Telefon przechowuje krótkotrwały token z `ResetThreadBrowser` tylko w pamięci.
Wysyła go raz po potwierdzeniu właściciela. Zamknięcie strumienia obrazu przez
workera nie rozstrzyga wyniku resetu. Po błędzie **Retry** ponownie sprawdza
sterowanie. Kolejny reset wymaga nowej próby i potwierdzenia.

## Transport: czy React Native obsługuje gRPC?

W otwartym wątku pliki zajmują lokalne zakładki obok rozmowy. Kapsułka łączy
sygnet projektu i nazwę aktywnej karty. Na telefonie dotknięcie dowolnego miejsca w kapsułce otwiera menu Switch tab.
Kartą rozmowy jest tytuł wątku, także na liście kart. Tło nagłówka obejmuje pasek
stanu i stopniowo odsłania przewijane wiadomości.
Na telefonie `Back to threads` ma ikonę strzałki w lewo i wraca do listy;
hamburger pozostaje przełącznikiem sidebara w szerokim układzie.
Telefon pokazuje aktywną kartę,
a od 600 dp rzeczywistej szerokości nagłówka obok otwartego pliku widać również
kartę rozmowy. Długie tytuły i ścieżki mają ellipsis oraz pełne dostępne nazwy;
wskaźnik niezapisanej zmiany ma zarezerwowane miejsce. Wiersze menu kart mają cele 48 dp.
Menu obsługuje Keep tab, Move up/down i zamykanie z potwierdzeniem szkicu.
Każda karta pliku lub modułu ma osobny przycisk `Close tab` (×) w wierszu
Switch tab. Zamykanie nie wybiera karty ani nie zamyka listy; usunięcie aktywnej
przywraca ostatnio używaną kartę. Niezapisany plik otwiera potwierdzenie zapisu,
odrzucenia zmian lub dalszej edycji nad listą. Podczas zapisu zamknięcie jest
nieaktywne. Karta rozmowy pozostaje stała, bez przycisku zamknięcia.
Jeden czysty preview można zastąpić kolejnym plikiem; Edit utrwala go przed edycją.
Android Back wraca do `Thread` bez zamykania karty. Rozmowa i composer zachowują
stan podczas czytania pliku. Metadane maks. 12 kart na wątek / 30 wątków / 256 KiB
są lokalne dla parowania; szkice i zawartość nie trafiają do pliku metadanych.
Cache czystych plików ma limit 8 MiB, suma baz i szkiców 4 MiB.
Najwyżej dwa czyste pliki pozostają rozgrzane; pozostałe zachowują metadane do
ponownego odczytu. Unpair i odwołanie dostępu czyszczą dokumenty, tokeny i streamy,
również przy późnej odpowiedzi rozpoczętego zapisu. Zmiana korzenia zachowuje szkic
do jawnego skopiowania lub porzucenia; nie nadpisuje pliku w nowym worktree.

### Akcje pliku

Obok ścieżki znajduje się menu **File**. **Copy path** kopiuje pełną ścieżkę.
Na Androidzie przytrzymanie ścieżki na pasku kopiuje jej wyświetlaną wersję
bez skracania, a na iOS można zaznaczyć tekst. **Keep tab** utrwala kartę
podglądu. Dla pliku tekstowego **Copy text** kopiuje wczytaną treść.
Jeśli karta zawiera tylko początek pliku, ta akcja nosi nazwę **Copy preview**.

**File → Download file** pobiera całą zapisaną wersję, gdy w karcie nie ma
niezapisanych zmian. Przy PDF i innych plikach bez wbudowanego podglądu
**Download** widać od razu obok nazwy i rozmiaru. Na iOS arkusz udostępniania
pozwala wybrać **Save to Files**, na Androidzie systemowe okno zapisu pozwala
wybrać nazwę i miejsce docelowe. **Cancel** zatrzymuje transfer.

**Preview** otwiera Quick Look na iOS. **Open with…** na Androidzie przekazuje
wybranej aplikacji tymczasowy dostęp do odczytu jednej kopii. Obsługiwane formaty
zależą od urządzenia i aplikacji. Dotyczy to m.in. PDF, DOCX, XLSX, PPTX, obrazów,
filmów i archiwów ZIP. Brak programu do otwarcia pliku nie blokuje pobierania.
HTML i SVG pozostają kodem źródłowym.

Telefon wykorzystuje pełne bajty już dostępne w karcie albo pobiera plik na
żądanie przez `ReadThreadFile.downloadRange` w częściach do 1 MiB. Wymaga to
obsługi `thread_file_download_v1` po stronie komputera. Każda część musi pasować
do tej samej ścieżki, wersji i rozmiaru. Telefon sprawdza też zgodność z bajtami
obecnymi w karcie. Załączniki dokumentów korzystają z zakresów `GetAttachment`.
Prywatna kopia w pamięci podręcznej służy wyłącznie do podglądu lub eksportu.
Telefon usuwa ją po eksporcie, przerwaniu transferu lub zamknięciu widoku.
Przy pierwszym pobraniu po ponownym uruchomieniu usuwa też pozostałości poprzedniej sesji.

Po zmianie treści pod ścieżką pojawia się **Unsaved**, a obok menu przycisk
**Save**. W menu można wtedy skopiować szkic (**Copy changes**) lub odrzucić
zmiany (**Discard changes**). **Reload** i **Delete file** są dostępne tylko
bez niezapisanych zmian. Usunięcie pliku i odrzucenie zmian wymagają potwierdzenia.
Menu w nagłówku wątku nadal dotyczy rozmowy.

**Source** pokazuje ponumerowane linie i zakres wskazany przez link lub **Go to line**.
Po powrocie do karty aplikacja przywraca pozycję przewijania dopiero po
ukończeniu indeksowania i pomiarze listy. Nowy link do linii ma pierwszeństwo;
zdarzenia przewijania podczas przygotowania listy nie nadpisują starego offsetu.
Bardzo długie linie dzieli na fragmenty do 4096 znaków bez utraty treści i par
surogatów, pod tym samym numerem.
Edycja pozostaje natywnym polem tekstowym bez kolorów podczas pisania. Edytowalny
Markdown otwiera się w **Edit**. **Source** pokazuje szkic z numerami linii,
a **Rendered** formatuje bieżący szkic, także przed zapisaniem. W widoku tylko do
odczytu pozostają akcje **View source** i **Render Markdown**. **Rendered** montuje
komponent web/desktop w lokalnym WebView. HTML przechodzi przez wspólną listę
dozwolonych elementów, a Mermaid ładuje się z pakietu aplikacji przy pierwszym
diagramie. Podgląd obsługuje linki, rozwijane sekcje, tabele i wzory KaTeX. Obrazy
z repozytorium klient pobiera przez istniejący odczyt pliku wątku. CSP dopuszcza
skrypty pakietu oraz dane obrazów i czcionek; akcje otwierania plików, linków
i kopiowania wykonuje aplikacja. Podświetlanie źródła i **Preview changes** dla
pozostałych plików korzystają z ograniczonych okien tokenów z workera.
Nie dodajemy modułu natywnego. Link pliku z izolowanego transkryptu przechodzi do
workspace'u właściwego wątku; załączniki i bloby zachowują swoje viewery.

### Moduły wątku

`+` obok przełącznika kart otwiera moduły Files, Pull requests, Tasks i Connectors w pełnej
karcie bieżącego wątku. Modules otwiera arkusz minimalnego modułu z wyborem,
Open in tab i Close module. Szczegóły wątku mają osobny arkusz; otwarcie jednego
zamyka drugi. Nie ma dokowanego panelu na telefonie. Wybrany moduł i karty są
metadanymi urządzenia, a otwartość arkuszy jest przejściowa.

Lista PR przenosi się do modułu Pull requests; w podsumowaniu pozostaje skrót
najnowszego PR. Pełna karta zachowuje Summary/Timeline/Code i istniejące akcje,
a przygotowanie kontekstu/cytowanie wybiera Thread i aktualizuje jego szkic bez
zmiany trasy. Tasks rozdziela harmonogramy od zadań w tle i otwiera wynik zadania
w karcie. Connectors edytuje dostęp do konta dla całego projektu wątku. Nieaktywne moduły są
odmontowane, dane korzystają ze współdzielonego cache parowania, a ponowne
otwarcie sekcji PR korzysta z zapamiętanej prezentacji. Nie zmieniamy konfiguracji
natywnej ani fingerprintów.

Files używa `FlatList` ze stałą wysokością wiersza co najmniej 48 dp, dostosowaną
do skali tekstu. Okno montowania ma do 80 wierszy na obsługiwanych viewportach;
`Load more` pobiera po 100 dzieci bieżącego katalogu. Arkusz i pełna karta
współdzielą model drzewa, bez zagnieżdżania listy w scrollu arkusza. Dotknięcie pliku
otwiera preview; Keep tab utrwala go w przełączniku kart. Litery statusu Git i opisy
dostępności uzupełniają kolory. Symlinki i usunięte wpisy są nieaktywne.

Cache drzewa ma osobny limit 1 MiB zakodowanego payloadu, do 30 wątków, po 128
węzłów katalogów i 30 rozwinięć. Listowania mają wspólny limit dwóch równoległych
odczytów; po zamknięciu ostatniego widoku odczyty i kursory są zwalniane. Brak
pollingu w tle. `Reload files` odświeża zmiany spoza Canopy; własny zapis i usunięcie
unieważniają drzewo wątku. Przekroczenie budżetu lub wygaśnięcie kursora pokazuje
ponowny odczyt folderu. Starszy gateway/worker dostaje komunikat o aktualizacji.

Ścieżki plików w wiadomościach agenta (kod inline i linki Markdown) otwierają podgląd przez
`ReadThreadFile` z ID wątku i elementu źródłowego. Rozstrzygnięcie nazw, wybór spośród kilku dopasowań,
uprawnienia i limity są wspólne z webem; dla połączonego komputera odczyt wykonuje gateway domowy.
Podgląd pokazuje względną ścieżkę i komputer, tekst/Markdown, a dla obrazów rastrowych również
wymiary i rozmiar. Binaria nie mają akcji Edit. Reload zachowuje rozstrzygniętą ścieżkę i hash;
edycja tekstu oraz Delete file wymagają hasha odczytu. Nieudany zapis i reconnect nie porzucają szkicu,
a zamknięcie lub porzucenie zmian wymaga potwierdzenia. Karta wczytuje do 2 MiB,
a edytor obsługuje do 400 KiB. [Pobranie całego pliku](#akcje-pliku) działa niezależnie od tych limitów.

Pełnoekranowy viewer obrazów (`ImageViewer`) obsługuje galerie, obrazy w wiadomościach agenta i wszystkie
obrazy załączone do jednej wiadomości. Gesty działają na wątku UI (Gesture Handler + Reanimated): przesunięcie
w bok zmienia obraz i zatrzymuje się na końcach, pinch i podwójne stuknięcie powiększają wokół palców,
powiększony obraz przesuwa się do krawędzi, a dalej wciąga sąsiedni. Przeciągnięcie w pionie przy dopasowanym
rozmiarze zamyka viewer, a tło i nagłówek wygaszają się, odsłaniając wątek. Montowane są tylko bieżący obraz
i sąsiedzi. Przyciski Previous/Next i akcje dostępności (zoom) zostają; przy reduced motion domknięcia są
natychmiastowe. Pinch i pan mogą działać jednocześnie; podwójne stuknięcie konkuruje z nimi,
więc rozpoznane przesunięcie anuluje oczekujący zoom. Ruch palca większy niż próg rozpoczęcia
przesuwania (8 dp) nie jest stuknięciem, także podczas szybkich zmian kierunku.

Natywne gRPC wymaga HTTP/2 i dostępu do trailers; fetch React Native nie udostępnia
takiego interfejsu. Nie używamy natywnego transportu gRPC ani biblioteki Node w telefonie.
`@connectrpc/connect-web@2.3.0` wysyła **Connect z binarnym protobuf** przez jawnie
przekazany transport z `src/api/pinned.ts`. Gateway korzysta z `connectNodeAdapter`, więc obsługuje ten
sam `ui.GatewayService` bez translacji DTO i bez pośrednictwa BFF. gRPC-Web również
jest obsługiwany przez serwer, ale aplikacja wybiera Connect. Unary i server streaming
działają po HTTP/1.1; bidirectional streaming WorkerLink nadal wymaga HTTP/2.

Lokalny moduł Expo `modules/canopy-pinned-fetch` używa URLSession/Network na iOS oraz
OkHttp/SSLSocket na Androidzie. Weryfikuje dokładny SHA-256 certyfikatu komputera przed
wysłaniem kodu lub tokenu; nie ufa systemowym CA ani nazwie hosta. Odrzuca przekierowania,
nie używa cookies i przekazuje porcje odpowiedzi do `ReadableStream` z anulowaniem.
Most przesyła każdą porcję jako standardowy base64 z dopełnieniem (`base64EncodedString` na iOS,
`Base64.NO_WRAP` na Androidzie). `src/api/base64.ts` dekoduje ją przez `Uint8Array.fromBase64`,
gdy silnik JS go udostępnia, a w przeciwnym razie blokowo (4 znaki na 3 bajty) do jednej
alokacji, bez pośredniego łańcucha `atob`. Uszkodzona porcja kończy wywołanie błędem i anuluje
je natywnie zamiast przekazywać Connectowi błędne bajty; puste porcje są pomijane. Logika
mostu (`src/api/pinned-fetch.ts`) nie zależy od Expo: `src/api/pinned.ts` tylko wiąże ją
z modułem `CanopyPinnedFetch`, więc testy integracyjne podstawiają atrapę na granicy mostu.
`WatchOverview` i `WatchThread` nie czekają na zakończenie całej odpowiedzi. Moduł wymaga
nowego development buildu; poprzedni build z samym `expo/fetch` nie wystarczy.

Android rozdziela ograniczone pule żądań unary i streamów Connect przed wysłaniem,
według `Content-Type`. Unary ma limit 16 żądań łącznie i 8 na host, a streamy 32
łącznie i na host. Dispatchery są wspólne dla klientów przypiętych do certyfikatów
i przeżywają reset połączeń, więc długie subskrypcje nie zajmują slotów wysyłania,
zatrzymywania zadań ani pozostałych akcji. Odczyt streamu pozostaje w callbacku
OkHttp i zajmuje slot do końca odpowiedzi; anulowanie nadal zamyka własne wywołanie.
Zniszczenie modułu Expo anuluje aktywne i oczekujące RPC, zamyka sockety probe,
zwalnia pule oraz zatrzymuje executory. Granica cyklu życia blokuje późne zdarzenia
i odpowiedzi promise do usuniętego mostu, także po wcześniejszym resecie połączeń.
Zmiana tej konfiguracji wymaga nowego APK; aktualizacja samego JS nie wystarczy.

Telefon korzysta z tego samego listenera [Network access](network-access.md), co połączone
komputery, bez certyfikatu klienta. Ten listener obsługuje HTTP/1.1 i HTTP/2, GatewayService
i MobilePairingService. Żądania z `Origin` są odrzucane; przeglądarka używa BFF.
Nie wymaga Tailscale Serve, systemowego CA, konfiguracji portu mobilnego ani proxy HTTPS.
VPN jest opcjonalną trasą między sieciami; TLS musi kończyć sam Canopy.

### iOS: ATS i przypięty certyfikat

Na iOS moduł używa URLSession; delegat porównuje SHA-256 certyfikatu z pinem i odpowiada
`.useCredential`. Przy włączonym ATS CFNetwork po tej odpowiedzi ocenia zaufanie jeszcze raz:
polityką SSL z nazwą hosta i systemowymi CA, niezależnie od kotwic i polityki ustawionych na
obiekcie zaufania. Samopodpisany certyfikat komputera tej oceny nie przechodzi (`AnchorTrusted`,
`SSLHostname`, `ServerAuthEKU`, `OtherTrustValidityPeriod`). Log CFNetwork pokazuje wtedy
`ATS failed system trust`, a żądanie kończy się `NSURLErrorDomain -1200` (błąd TLS `-9802`), także
dla adresów IP. `probe` używa Network.framework, którego ATS nie dotyczy, więc handshake
przechodził i błąd pojawiał się dopiero przy pierwszym RPC.

Dlatego `app.config.ts` ustawia `NSAllowsArbitraryLoads: true`. Wyjątek per domena nie wystarczy:
`NSExceptionDomains` nie przyjmuje adresów IP, a nazwy hostów ustawia użytkownik. Klucz
`NSAllowsLocalNetworking` nie może być ustawiony, bo iOS ignoruje wtedy `NSAllowsArbitraryLoads`.
Granicą zaufania jest pin, nie ATS. Aplikacja łączy się z komputerem tylko przez ten moduł, który
przyjmuje wyłącznie HTTPS i ufa tylko przypiętemu certyfikatowi. HTTP poza adresami lokalnymi blokuje
kod klienta (wyłącznie JS development), linki otwiera przeglądarka systemowa, a Markdown nie pobiera obrazów.

App Store: `NSAllowsArbitraryLoads` wymaga uzasadnienia przy przeglądzie. Uzasadnienie: aplikacja
łączy się z serwerem hostowanym przez użytkownika (adres IP lub własna nazwa) z certyfikatem
samopodpisanym, weryfikowanym przez przypięty odcisk SHA-256 przekazany przy parowaniu.

Połączenie z iOS sprawdzaj buildem `bunx expo run:ios --configuration Release` z HTTPS i pinem.
Lokalne HTTP z `CANOPY_DEV_HTTP=1` omija tę ścieżkę.

Błędy transportu niosą natywną domenę i kod, bez adresu: na iOS `NSURLErrorDomain -1200 / -9802`
(drugi to kod błędu TLS strumienia), z probe `POSIX 61`, `TLS -9808` albo `timeout`; na Androidzie
klasę wyjątku i jego przyczyny (`SSLHandshakeException / CertPathValidatorException`). Aplikacja
dopisuje kod w nawiasie do komunikatu przy parowaniu i w „Cannot reach this computer securely”
po nieudanym probe. Kod ostatniego błędu streamu („Last error: …”) pokazuje arkusz statusu połączenia
(stopka listy lub „Details” w banerze). Każda trasa ma osobny wynik: rodzaj i pełną nazwę hosta lub IP z niestandardowym portem,
„DNS failed”, „Timed out after N ms”, „TLS pin mismatch”, „Connection refused” albo „OK in N ms”.
„In use” oznacza wybraną trasę. „Copy details” kopiuje pełne adresy, wyniki i czas sprawdzenia;
nie kopiuje tokenu, pinu ani danych żądań. Wyniki pozostają tylko w pamięci aplikacji.

## Wersje i Bun workspace

Zależności aplikacji: Expo **58.0.26**, React Native **0.88.1**,
React **19.3.0**, Expo Router **58.0.32**. Wersje przypina `apps/mobile/package.json`.
Zachowane są `src/app`, Router, Hermes, domyślna New Architecture i CNG.
Bez `react-native-web`, Expo web, NativeWind i dodatkowego systemu komponentów.

Metro korzysta z `getDefaultConfig` z `expo/metro-config`. SDK 58 sam wykrywa
workspaces Bun, eksporty TS `@canopy/contracts` i współdzielony reducer itemów
`@canopy/domain/items`. Nie dodawaj dawnych `watchFolders` ani ręcznych aliasów.
Po zmianie linkera lub przeniesieniu checkoutu uruchom `bunx expo start --dev-client --clear`.

W `bunfig.toml` jest `install.linker = "hoisted"`. Izolowany linker Bun powodował,
że Expo Doctor widział kilka fizycznych instalacji tych samych wersji modułów native.
Po `bun install` z hoisted Doctor przechodzi. Pakiety wymagające JS API TypeScript
(SvelteKit i typescript-eslint) potrzebują TS 6. Root używa oficjalnego aliasu
`typescript: npm:@typescript/typescript6@6.0.2`, a `@typescript/native: npm:typescript@7.0.2`
zachowuje binarkę `tsc` 7 dla pozostałych workspace'ów. Web/mobile mają własny TS 6.0.3.
ESLint 9.39.5 jest przypięty, bo obecny eslint-plugin-react nie obsługuje ESLint 10.
EAS Build używa Bun 1.4.5 zgodnie z `mise.toml`. Lockfile w wersji 3 zapisuje
regułę, która przypina poprawiony `minimatch` w generatorze fingerprintu Expo.

Animacje stanu UI robi `react-native-reanimated` **4.7.1** z `react-native-worklets` **0.13.0**
(wersje z `bunx expo install`). Wtyczkę Babel worklets konfiguruje sam `babel-preset-expo`,
więc aplikacja nie ma `babel.config.js`. To moduły natywne: po ich dodaniu potrzebny jest nowy
development build (lokalny `expo run:*` albo `eas build --profile development`); stary build
z nowym bundlem JS kończy się błędem braku modułu. Nightly TestFlight i buildy EAS budują je same.

Hermes obsługuje BigInt wymagany przez protobuf-es (`uint64`, m.in. seq).
SDK 58 / RN 0.88 udostępnia TextEncoder i TextDecoder; Expo inicjalizuje
`structuredClone` oraz ReadableStream przed wejściem Routera. Nie dodajemy konkurencyjnych
polyfilli. Idempotency key kompozytora pochodzi z natywnego `expo-crypto.randomUUID()`;
aplikacja i Connect nie wymagają globalnego `crypto.getRandomValues`.

## Parowanie i granica uprawnień

1. Na już połączonym urządzeniu otwórz **Settings → Devices → Pair a phone**.
   `CreateMobilePairing` akceptuje token BFF albo sparowanego telefonu/desktopu.
   Nowy telefon nigdy nie otrzymuje service tokenu.
2. Gateway generuje 64 losowe bity jako kod `XXXX-XXXX-XXXX-XXXX`, ważny 10 minut.
   QR zawiera lokalnie wygenerowany JSON `{type:"canopy-pair",version:2,addresses,fingerprint,code}`,
   nie URL z sekretem. Kod nie trafia do zewnętrznego serwisu QR.
3. Telefon skanuje kod przez expo-camera albo użytkownik wkleja kod, HTTPS URL i pełny odcisk SHA-256.
   Po skanie użytkownik potwierdza adres i nazwę przyciskiem **Pair this phone**.
4. Publiczny `MobilePairingService.ExchangeMobilePairing` atomowo zużywa kod i zwraca
   token urządzenia `canopy_device_…` (256 losowych bitów). Baza przechowuje tylko SHA-256.
5. `expo-secure-store` zapisuje token, pin, listę tras i ostatnią działającą trasę. Na iOS używa
   `WHEN_UNLOCKED_THIS_DEVICE_ONLY`; Android backup wyklucza klucze SecureStore.
   Nie ma logowania tokenu, cookies, storage przeglądarki ani service tokenu w aplikacji.

Migracja **0046_mobile_devices** tworzy `mobile_pairings` i `mobile_devices`:
właściciel, nazwa/platforma, utworzenie, last seen, revocation, hash kodu/tokenu.
Transakcja z blokadą wiersza i ponownym sprawdzeniem czasu zapobiega podwójnej wymianie,
wyścigowi z revoke i zużyciu po wygaśnięciu. Maksymalnie 20 aktywnych zaproszeń właściciela.
Wymiana ma limit 10 odrzuconych kodów/min na adres klienta (IPv4 albo prefiks IPv6 /64) oraz
wspólny sufit 60 wymian/min na proces, liczący także udane. Adres to peer gniazda TCP; nagłówki
proxy (`X-Forwarded-For`) go nie zmieniają. Zmiana kodu nie resetuje limitu, a wyczerpany limit
jednego adresu nie blokuje innych. Udana wymiana nie zużywa limitu adresu. Zła nazwa lub platforma
dostaje `InvalidArgument` przed sprawdzeniem kodu i nie zużywa żadnego z limitów. Za lokalnym
reverse proxy kluczem jest adres samego proxy, więc wszyscy jego klienci dzielą jeden limit adresu.
Wspólny klucz `unknown` dostają tylko żądania bez adresu gniazda.
Restarty resetują liczniki. Architektura zakłada jeden proces gatewaya.

Migracja **0056_mobile_network** odwołuje starsze tokeny i niewykorzystane kody. Urządzenia
z `pairing_version=1` mają w Settings jasne „Pair again”; zapis telefonu bez pinu prowadzi
na ekran ponownego parowania. Nowe urządzenia mają `pairing_version=2`.
`OverviewUpdate.mobile_routes` (764) ogłasza nowe adresy i nazwy hostów. Telefon zapisuje
je wyłącznie przy zgodnym pinie. Nie ponawia RPC po wysłaniu, aby nie dublować komend.

Wybór trasy (`src/api/routes.ts`, `route-selector.ts`, `route-race.ts`). Handshake TLS bez HTTP sprawdza
najpierw ręcznie podany adres, jeśli jest zapisany, potem IP Tailscale, ostatni sukces i pozostałe adresy.
Trasy, które zawiodły w ostatnich 10 s, idą na koniec.
MagicDNS nie jest potrzebny, gdy działa IP tailnetu. Kolejna próba startuje 250 ms po poprzedniej albo
od razu po jej błędzie; wygrywa pierwsza ze zgodnym pinem. Szybka próba trwa maksymalnie 2 s,
a po timeoucie ta sama trasa dostaje jeszcze 8 s na obudzenie tunelu VPN lub radia. Błąd DNS,
odmowa połączenia i niezgodny pin nie są ponawiane w tym wyścigu. Obie próby obejmuje także
termin po stronie JS, więc zawieszony DNS nie blokuje wyścigu bez końca.
Wszystkie żądania czekające na trasę dzielą jeden wyścig; anulowane żądanie go nie przerywa.
Trasa ze zgodnym pinem jest od razu współdzielona również podczas oczekiwania na nagłówki RPC.
Pozostaje wybrana bez limitu czasu: same upływ czasu i cisza w strumieniach nie uruchamiają probe.
Nagłówki odpowiedzi oraz dane i heartbeat strumienia potwierdzają zdrowie bieżącego wyboru.
Błąd transportu unieważnia trasę dla kolejnych żądań; anulowanie przez wywołującego nie psuje
jej innym żądaniom. Nie ma okresowych wyścigów ani probe szukających lepszej trasy w tle.
Nowy wyścig następuje po błędzie, zmianie sieci, powrocie z tła, „Reconnect now” lub usunięciu
bieżącego adresu z ogłoszenia. Dodanie lub przestawienie pozostałych adresów zachowuje działającą
trasę i strumienie. Reset anuluje stary wyścig; spóźnione odpowiedzi i błędy porzuconego wyboru
nie zmieniają nowego, nawet jeżeli oba wybory używają tego samego adresu.
Details zachowuje wyniki ostatniego wyścigu i trasę „In use” bez nowych sprawdzeń przy zwykłych żądaniach.
Starsze zapisy parowania i ogłoszenia są filtrowane także w telefonie: prywatne IPv4 kończące się `.0`
są pomijane jako prawdopodobne adresy sieci wirtualnych /24. Bez maski podsieci w kontrakcie to heurystyka:
może pominąć poprawny prywatny adres `.0` w większej podsieci; publiczne i Tailscale `.0` zostają.
Telefon aktualizuje zapis z ogłoszeń `mobile_routes` i odpowiedzi `UpdateNetworkAccess`.
Wyjątek dla chwilowo rozłączonego Tailscale opisano [poniżej](#tailscale-na-telefonie).
Przegrane i anulowane probe zamykają natywne sockety. Na Androidzie `probe` działa na własnych wątkach: Expo wykonuje
`AsyncFunction` wszystkich modułów na jednym wątku, a blokujący connect wstrzymywał inne wywołania.

Martwe połączenia: po powrocie z tła i po zmianie sieci (typ lub łączność z `expo-network`) aplikacja
woła `reset()` w samym zdarzeniu, zanim React wznowi strumienie. Kolejne żądania idą przez nowe
połączenia (iOS: nowa `URLSession`, Android: nowy klient i nowa pula OkHttp), wyścig tras startuje od nowa,
a po zmianie sieci strumienie subskrybują się ponownie. URLSession nie wysyła HTTP/2 PING, więc bez tego
iOS wysyłał żądania w połączenie zerwane podczas uśpienia (np. wygasłe mapowanie NAT), a pusta
odpowiedź wisiała do 24 h. Samo `evictAll()` usuwa tylko bezczynne połączenia: aktywne HTTP/2
mogłoby nadal przyjmować nowe żądania. OkHttp wysyła PING co 60 s i zamyka połączenie bez odpowiedzi
w kolejnym interwale; zwykłe odczyty strumienia nie mają read timeoutu. Strumień bez
nagłówków odpowiedzi po 40 s kończy się błędem `timeout` i łączy ponownie (każdy obserwowany strumień
zaczyna się od snapshotu, z którym idą nagłówki); żądania unary nie mają takiego limitu. Status
połączenia używa wspólnej maszyny `@canopy/client-state/connection-recovery`, opisanej poniżej.
„Reconnect now” resetuje transport i backoff wszystkich subskrypcji; sukces streamu
zeruje jego backoff. Zmiany natywnego probe i puli wymagają nowego builda iOS/Android, nie samego OTA.
Po zmianie portu zapisuje nowe trasy również z odpowiedzi `UpdateNetworkAccess`, nawet
bez strumienia overview. Usuwa nieaktualną ostatnią trasę; restart telefonu korzysta
z nowych adresów, zachowując ten sam pin i token urządzenia.

### Zmiana adresu gatewaya na telefonie

Dotknij komunikatu o utracie połączenia, statusu w stopce listy albo wybierz
**Settings → Devices → Show connection details**. Te wejścia działają także bez sieci.
W **Routes** sprawdź adresy i wyniki ostatnich prób. Jeśli na liście są tylko adresy
LAN, telefon podpowiada połączenie z siecią gatewaya lub podanie innego adresu.
Sam timeout nie rozstrzyga, czy brakuje trasy, czy komputer nie odpowiada.

Wybierz **Edit address** i wpisz adres HTTPS tego samego gatewaya z opcjonalnym portem,
bez ścieżki, parametrów i danych logowania. **Save and reconnect** zapisuje adres w SecureStore,
resetuje wybór trasy i wznawia subskrypcje, także w czasie oczekiwania na planowy restart.
Bez sieci **Save address** zapisuje zmianę na czas powrotu łączności.
Adres **Manual** pozostaje na telefonie po restarcie i po ogłoszeniu nowych tras.
Telefon zachowuje adresy automatyczne. Gdy adres ręczny jest też na liście automatycznej,
telefon traktuje go jako jedną trasę. **Use automatic routes** usuwa ręczny wybór.

Edycja nie zmienia konfiguracji nasłuchu, tokenu ani przypiętego certyfikatu.
Telefon wysyła żądanie dopiero po sprawdzeniu certyfikatu. Potrzebuje osiągalnej trasy
do gatewaya, np. przez wspólny VPN. Po zmianie certyfikatu trzeba ponownie sparować telefon.

### Stany połączenia i ponawianie

Status (2026-12-15, kod źródłowy). Przy starcie błąd odczytu `GetClientCapabilities`
lub brak łączności odblokowuje lokalną nawigację. Kolejne próby sprawdzenia migracji
serwera w tle nie zamykają ustawień ani edytora adresu. Gdy brakuje zapisanej listy
modułów, pomocniczy odczyt `GetSettings` ma limit 12 s. Zapisana lub właśnie odebrana
informacja o wymaganej migracji nadal blokuje zwykłą nawigację do potwierdzenia.
Na tym ekranie **Show connection details** pozwala sprawdzić trasy i poprawić adres.

Status (2026-12-07, kod źródłowy). Pod nagłówkiem widać jeden komunikat o połączeniu
lub zaplanowanej aktualizacji. Ma nieprzezroczyste tło, także nad przewijaną rozmową.
W czatach botów synchronizacja i odzyskiwanie aktualizacji korzystają z tego samego
miejsca. W wątku wskaźnik postępu synchronizacji w nagłówku ustępuje miejsca
komunikatowi o utracie połączenia, błędzie lub aktualizacji. Dotknięcie komunikatu
otwiera szczegóły. Błędy, które zatrzymały aktualizacje rozmowy, pokazują akcje
ponowienia od razu pod opisem.

Jedno źródło reguł dla mobile i web/desktop: `packages/client-state/src/connection-recovery.ts`.
Stan dostępności jest niezależny od aktywności próby (`retrying`, `retryAt`):

| Stan | Zdarzenie | Następny stan |
| --- | --- | --- |
| `live` | utrata streamu / nowe połączenie po wznowieniu | `reconnecting` |
| `reconnecting` | 3 nieudane próby lub 12 s bez udanego połączenia | `unavailable` |
| `reconnecting` / `unavailable` | nowa próba, probe, ręczne ponowienie, zmiana sieci, foreground | ten sam stan |
| dowolny | snapshot streamu potwierdzający synchronizację (web: `ready` i udana resynchronizacja) | `live` |

`unavailable` jest zatrzaśnięty do sukcesu. Sam handshake, nowe żądanie ani aktywny wyścig
tras nie cofają tej decyzji. `offline` i `paused` są nakładkami prezentacji: brak sieci lub
tło wstrzymują subskrypcje bez usuwania zapamiętanego `unavailable`. Nieodwracalne błędy
uprawnień lub brakującego wątku kończą subskrypcję stanem `error`; odwołanie tokenu usuwa sesję.
Na telefonie pierwsze otwarcie watcha wątku czeka na historię w stanie `connecting`. W tym czasie
obowiązuje natywny timeout odpowiedzi. Pierwsza ramka kontrolna i niepełne partie
potwierdzają połączenie i utrzymują `syncing` bez licznika niedostępności. Dopiero
gotowy snapshot lub ostatnia partia przywraca `live` i odblokowuje kompozytor.
Błąd lub przedwczesny koniec watcha uruchamia obsługę awarii. Pasek boczny osobno
śledzi dostępność przez `WatchOverview`.
Zaplanowane restarty nadal korzystają z osobnego komunikatu i próby co 2,5 s w ograniczonym oknie.
Ponowne połączenie z `WatchOverview` może odtworzyć zapis restartu.
Telefon pomija wygasłe zapowiedzi i zapowiedzi zakończonych prób. Krótki baner wyniku
ma jeden termin dla całej sesji parowania, wspólny dla wszystkich ekranów.
Podczas startu i zamykania sama wersja z GetUpdates nie kończy zapowiedzi. Gdy odczyt
rozpoczęty po zapowiedzi restartu bez wersji docelowej potwierdzi gotowość samodzielnego
binarnego gatewaya, telefon usuwa baner i przywraca zwykły stan połączenia.

Backoff: 1 / 2 / 4 / 8 / 16 / 30 s z jitterem 80–100%, nigdy ponad 30 s. Czas oczekiwania
liczy się od zakończenia nieudanej próby. Dla watcha wątku sukces zeruje backoff
dopiero po 10 s stabilnego live; pojedynczy odebrany batch nie kasuje kolejnych awarii.
Utrata transportu bez błędu skopowanego do wątku nie wyczerpuje budżetu napraw
projekcji. Przedwczesny koniec strumienia nadal go zużywa. Podczas czytania rozmowy telefon obserwuje
tylko kursor otwartego wątku. Wspólny `ThreadWatchLiveness` wykrywa
10 s bez postępu kursora przy nowszym head i wznawia watch inkrementalnie;
nie zastępuje zachowanych stron ani kursora checkpointem warmera. Tło/offline
wstrzymują kontrolę; odstęp napraw rośnie od 30 s do 5 min i nie ma limitu prób.
Diagnostyka zlicza je w `Timeline recoveries`, log zawiera tylko czas i numer próby.
Dla pozostałych subskrypcji sukces zeruje go od razu. Zmiana sieci (`expo-network`, bez nowej
zależności NetInfo), foreground oraz „Reconnect now” zerują backoff. Reset nie usuwa
decyzji o niedostępności. Wszystkie żądania telefonu dzielą także cooldown po nieudanym
wyścigu tras; odczyty i niezależne subskrypcje nie uruchamiają dodatkowych probe w tym oknie.
Nowe żądanie w cooldownie dostaje ostatni błąd; nie jest kolejkowane do późniejszego wysłania.
Anulowanie pojedynczego wywołania nie przerywa wspólnego wyścigu. Reset transportu go anuluje
i odgradza spóźnione wyniki. Żadne RPC, które mogło dotrzeć do gatewaya, nie jest odtwarzane.

Arkusz pokazuje aktywność wyłącznie w zarezerwowanym wierszu „Retrying in N s” / „Retrying…”.
Opis, ostatni błąd i trasy przewijają się razem. Długie adresy zajmują kilka wierszy. Przyciski pozostają widoczne.
Każda trasa zachowuje ostatni wynik i czas sprawdzenia podczas kolejnego probe, a mały
wskaźnik obok oznacza sprawdzanie. Nagłówek „Routes” przypina się przy przewijaniu. Ruch wskaźników
respektuje ograniczenie animacji. Retry nie zamyka arkusza ani go nie montuje ponownie,
również gdy otwarto go z banera i połączenie właśnie wróciło.
Dłuższa niedostępność gatewaya pojawia się przy decyzji `unavailable` i znika po sukcesie.
Na listach Threads i Bots baner połączenia lub aktualizacji wchodzi w mierzoną wysokość
nagłówka. Pierwszy wiersz listy mieści się pod całym komunikatem, także wielowierszowym. Scrim arkusza
pozostaje niezależny od kolejnych prób. Web/desktop używa tego samego backoffu i histerezy,
popovera statusu z ręcznym retry oraz banera nad treścią bez zmiany jej geometrii.

Odświeżenie `WatchThread.controls` co 5 s pozostaje na tym samym strumieniu
i zachowuje `live`; tylko jawny catch-up lub utrata transportu zmienia gotowość.
Powtórzone `controls` i pusta partia z tym samym checkpointem nie powodują
ponownego renderowania ekranu wątku. React dostaje zmianę, gdy zmienia się
snapshot, postęp synchronizacji lub stan połączenia. Liveness i diagnostyka
nadal przetwarzają odbierane ramki.
Wspólny helper kompozytora toleruje 1 s non-live po synchronizacji, bez zmiany
geometrii przycisków. Send czeka z niezmiennym żądaniem do live, Stop pozostaje
osiągalny i po powrocie dotyczy wyłącznie nadal działającej tury. Szczegóły:
[potwierdzenie wiadomości](ui-api.md#potwierdzenie-wiadomości).
Build developerski loguje znaczniki czasu, powody zmian stanu i licznik otwarć
watcha (`Stream connection changed`, `Stream watch started`), bez treści,
identyfikatorów wątków, adresów ani tokenów. Licznik rozróżnia zmianę gotowości
od rzeczywistego ponownego otwarcia transportu.

Awaria watcha wątku zachowuje własny powód w Details, również przy zdrowym overview.
Opis mówi np. o zbyt dużej aktualizacji lub brakujących aktualizacjach; szczegóły
zawierają kod RPC i kategorię z zamkniętej listy. Luka seq wznawia ostatni atomowy
checkpoint bez usuwania cache ani stron historii. Trzecia kolejna awaria kończy
automatyczne naprawy; 10 s stabilnego live odnawia ich budżet. Diagnostyka zlicza
te kategorie i rozmiar odrzuconej partii, bez tekstu błędu i treści wątku.
Przedwczesny koniec streamu bez błędu również liczy się jako awaria watcha;
anulowanie przy przejściu w tło nie zużywa budżetu i zachowuje checkpoint.
Planowy koniec offline watcha po odzyskaniu obecności domu zachowuje kategorię
`computer_unreachable` i nie zużywa budżetu błędów samego wątku.

### Tailscale na telefonie

Gateway oznacza automatycznie wykryte adresy Tailscale w ogłoszeniu tras.
Telefon zapisuje te oznaczenia razem z adresami. Gdy gateway ogłasza np. sam LAN
i podaje port dozwolonego, chwilowo rozłączonego Tailscale, telefon zachowuje
wcześniej oznaczone adresy z tym samym portem i odciskiem certyfikatu.
Kolejne niepuste ogłoszenie usuwa nieaktualne adresy po zmianie portu, wylogowaniu
z Tailscale lub wykluczeniu go z **Allowed networks**. Starsze gatewaye ogłaszają
samą listę tras, która zastępuje poprzednią.

Po aktualizacji telefonu i gatewaya telefon musi raz odebrać ogłoszenie z włączonym
Tailscale, żeby zapamiętać, które adresy gateway wykrył automatycznie.
Jeśli w telefonie został tylko LAN, połącz go z Wi-Fi laptopa przy włączonym
Tailscale na obu urządzeniach. Otwórz Canopy i poczekaj, aż w **Details → Routes**
pojawi się adres Tailscale. Możesz wtedy wyłączyć Wi-Fi i sprawdzić połączenie
na danych komórkowych bez ponownego parowania telefonu.

Na Androidzie w ustawieniach VPN włącz **Always-on VPN** dla Tailscale, a w ustawieniach
baterii aplikacji Tailscale wybierz **Unrestricted**. Nazwy i położenie opcji zależą od
producenta telefonu. Na iOS skonfiguruj [VPN On Demand w Tailscale](https://tailscale.com/docs/features/client/ios-vpn-on-demand)
tak, by VPN łączył się automatycznie przez Wi-Fi i sieć komórkową poza siecią domową.

W **Details** każda trasa ma własny wynik. **DNS failed** dla `<host>.ts.net` oraz
**Timed out** dla `100.x.y.z` sugerują wyłączony Tailscale na telefonie — włącz go.
Jeśli Tailscale jest włączony, ale wszystkie trasy mają **Timed out**, wyłącz go i włącz
ponownie w aplikacji Tailscale. Timeout LAN poza domową siecią jest spodziewany.
Ten wzorzec nie dowodzi, że komputer działa; jeśli restart VPN nie pomaga, sprawdź także
dostępność komputera i jego Network access.

Canopy pokazuje wskazówkę w opisie arkusza połączenia wyłącznie wtedy, gdy ostatni
zakończony wyścig nie znalazł żadnej działającej trasy, a wszystkie trasy Tailscale
zakończyły się błędem DNS lub timeoutem. Niezgodny pin i odmowa połączenia na trasie
Tailscale wykluczają wskazówkę. Tytuł pozostaje „Gateway unavailable”, a baner z tą wskazówką
czeka na tę samą decyzję o niedostępności. **Copy details** nadal kopiuje wyniki wszystkich tras.
Na Androidzie **Open Tailscale** otwiera aplikację przez jej URL nawigacji; jeśli system
nie obsłuży linku, Canopy prosi o ręczne otwarcie. Na iOS otwórz Tailscale ręcznie.

`expo-network` 58.0.5 na Androidzie sprawdza transport Wi-Fi i komórkowy przed VPN, więc
brak typu `VPN` nie potwierdza wyłączonego tunelu. iOS nie udostępnia osobnego stanu VPN.
Dlatego komunikat mówi o możliwym wyłączeniu lub zawieszeniu Tailscale. Klucz zmiany sieci
obejmuje typ, łączność i `isInternetReachable`; na iOS ostatnie pole powtarza łączność.
Gdy przełączenie VPN nie zmienia tych pól, aktywne subskrypcje ponawiają wyścig tras
według wspólnego backoffu, także podczas wskazówki Tailscale. Same próby nadal mają
dotychczasowe limity czasu. Nowe próby nie startują w tle; powrót do aplikacji resetuje
transport i wznawia strumienie. Ponawianie obejmuje subskrypcje i handshake, nigdy RPC,
które mogło dotrzeć do komputera. Zmiana pozostaje w JS/TS i nie wymaga nowego buildu.

Token urządzenia autoryzuje GatewayService jako **obecnego pojedynczego właściciela**.
Token urządzenia nie ma terminu ważności — działa do odwołania. Termin ważności dotyczy
jednorazowego kodu parowania, nie tokenu.
To pełny dostęp właściciela, nie osobna rola read-only. Interceptor zapisuje identity
urządzenia w context i porównuje właściciela w DB z użytkownikiem core. Zarządzanie
urządzeniami, workerami, siecią, komputerami i aktualizacjami jest dostępne również
telefonowi przez te same owner-scoped RPC co BFF. Telefon jest zdalnym interfejsem
właściciela, bez własnej bazy i bez osobnej roli administracyjnej.
`UnpairMobileDevice` odnosi się wyłącznie do identity wywołującego urządzenia.
Rodzaj `desktop` ustala gateway podczas tworzenia zaproszenia; kod telefonu nie
działa w wymianie desktopowej. Lokalny kanał sterowania aplikacją desktopową
nadal wymaga własnego uwierzytelnienia i nie należy do mobilnego klienta.
Przyszłe logowanie/multi-user musi zastąpić to mapowanie, nie rozszerzyć współdzielony token.

### Powiadomienia push

Powiadomienia o aktywności włączonych modułów można uruchomić w **Settings → Notifications**.
„Restore device defaults” w tej sekcji włącza alerty w aplikacji i wyłącza powiadomienia
systemowe dla tego telefonu. Zgoda systemu i preferencje czasu mają osobne ustawienia.
Po otwarciu rozmowy treść jest pobierana tym samym
Connect z przypiętym TLS. Podgląd jest już w powiadomieniu, więc do jego
wyświetlenia wystarczy łączność telefonu z usługą push. Szczegóły zdarzeń
i metadanych opisuje
[notifications.md](notifications.md#push-na-ios-i-androidzie).

Włącz **System notifications** i udziel zgody systemowej. Gdy gateway korzysta
z relaya Canopy, relay weryfikuje aplikację i wydaje poświadczenie dla tego telefonu.
To domyślna konfiguracja lokalnego Desktopu. Ponowna atestacja odbywa się przy
otwarciu aplikacji, bez ponownego pytania o zgodę systemową. W trakcie weryfikacji
obowiązuje dotychczasowe poświadczenie, dopóki jest ważne. Relay Canopy lub
własny relay można wybrać w webie serwerowym i w obu trybach Desktopu w
**Settings → Network access → Push relay**.

Wyłączenie **System notifications** zapisuje wybór na telefonie i usuwa lokalny
klucz podglądu także offline. Aplikacja ponawia wyrejestrowanie przy następnym
połączeniu z gatewayem. Dostawca może jeszcze doręczyć wcześniej przyjęty alert,
ale telefon bez klucza nie odszyfruje podglądu.

Wymagany jest nowy build Expo SDK 58 z `expo-notifications` i modułem natywnym
`CanopyPushPreview`. Automatyczna aktywacja wymaga także `@expo/app-integrity`.

- **iOS.** Skonfiguruj poświadczenia APNs w projekcie EAS aplikacji. Plugin Expo
  dodaje uprawnienie APNs, a plugin Canopy tworzy i osadza rozszerzenie
  `CanopyPushPreviewService` (`<bundleIdentifier>.push-preview`). EAS potrzebuje
  profilu podpisywania dla rozszerzenia i dostępu do współdzielonej grupy Keychain.
  `Info.plist` rozszerzenia zawiera własne `CFBundleName` do walidacji paczki przez App Store Connect.
  Klucz podglądu jest dostępny po pierwszym odblokowaniu bieżącego urządzenia.
  Ustaw uprawnienie App Attest dla głównego App ID. Fizyczny iPhone w TestFlight
  zgłasza atestację produkcyjną.
  Plugin Canopy dodaje tryb tła `remote-notification`. Moduł natywny obsługuje
  w nim ciche pushe, które usuwają powiadomienia przeczytane na innym urządzeniu.
- **Android.** Dodaj `CANOPY_ANDROID_GOOGLE_SERVICES_FILE` jako zmienną typu
  File w środowisku EAS używanym przez build. Plik `google-services.json`
  musi odpowiadać pakietowi Androida. Skonfiguruj też poświadczenie FCM v1 dla
  projektu w EAS. Canopy odbiera wysokopriorytetowe wiadomości z danymi w usłudze
  natywnej i wyświetla je w kanale `canopy-updates`. Ta sama usługa usuwa
  powiadomienia z listy w cichych pushach. Klucz jest chroniony
  przez Android Keystore i przechowywany poza kopią zapasową.
  Ustaw sekret GitHub Actions `CANOPY_ANDROID_GOOGLE_SERVICES_JSON` na tę samą
  zawartość pliku, żeby workflow obliczał zgodny fingerprint i publikował OTA
  dla binarki z FCM. Przy ręcznym `eas update` podaj ten plik przez
  `CANOPY_ANDROID_GOOGLE_SERVICES_FILE` w lokalnym środowisku.
  Play Integrity pobiera numer projektu Google Cloud z odpowiedzi relaya.
  Włączenie automatycznej aktywacji dla ręcznie instalowanego APK zależy od
  werdyktu Play Integrity i listy dozwolonych podpisów z konfiguracji relaya.

Próba na fizycznych urządzeniach obu platform powinna objąć wyrażenie zgody,
podgląd przy zablokowanym ekranie, pushe przy otwartej i zamkniętej aplikacji,
dotknięcie alertu przy zimnym starcie, zmianę parowania, cofnięcie zgody oraz
odczyt wątku na komputerze przy aplikacji w tle.
Zmiana modułów natywnych i rozszerzenia zmienia fingerprint, więc dystrybucja
tej funkcji wymaga binarki. [Wdrożenie relaya](deploy.md#relay-powiadomień-push).

Web pokazuje metadane i pozwala odwołać kod lub token. Revoke kończy otwarte streamy
w tym procesie i odrzuca kolejne RPC; pozostałe urządzenia zachowują dostęp.
Last seen sprawdzamy przy RPC, zapisując najwyżej raz/minutę; nie jest to heartbeat
stale otwartego połączenia. Zdarzenia overview 760–761 zawierają tylko metadane.
`WatchOverviewRequest.include_snapshot` (762) i `OverviewUpdate.mobile_snapshot` (763)
dają pełny stan po każdym reconnect. Zwykły BFF nie żąda tego snapshotu.
`MobileOverviewSnapshot.settings` (3) niesie ustawienia odczytane już po rozpoczęciu
subskrypcji, więc reconnect nie potrzebuje osobnego GetSettings; starszy gateway go nie
wysyła i telefon czyta wtedy GetSettings raz po snapshocie. Wersje ustawień tylko rosną:
starsza odpowiedź nie zastępuje nowszego zdarzenia.

Unpair w aplikacji najpierw odwołuje dostęp na gatewayu, potem usuwa SecureStore.
Intencję rozparowania zapisuje przed RPC; oczekiwane `Unauthenticated` streamów
czekają na jego wynik, zamiast pokazywać komunikat o nieoczekiwanym odwołaniu dostępu.
Nieudane RPC zachowuje parowanie, chyba że otrzymano rzeczywiste odrzucenie tokenu.
Późny błąd streamu poprzedniego klienta nie usuwa nowej sesji.
Gdy gateway jest niedostępny, **Forget pairing locally** wymaga potwierdzenia i wyraźnie
informuje o konieczności revoke w web. iOS Keychain może przetrwać reinstalację aplikacji;
usunięcie aplikacji nie zastępuje odwołania urządzenia na serwerze.

## Parowanie bez konfiguracji serwera

Otwórz **Settings → Devices → Pair a phone**. Jeśli dostęp sieciowy jest wyłączony,
przycisk włącza go i generuje QR jednym kliknięciem. Port zostaje zapisany; wykryte adresy
LAN i VPN odświeżają się automatycznie. Nazwy DNS i porty przekierowane dodaje się w
**Settings → Network access → Add hostname**. W kontenerze opublikuj port TCP według
[deploy.md](deploy.md#dostęp-sieciowy-telefony-klienty-desktopowe-i-workery).
Na telefonie i komputerze musi istnieć przynajmniej jedna wspólna trasa sieciowa.

Overview i listy połączonych komputerów korzystają z lokalnej projekcji gatewaya,
tak samo jak web/desktop. Reconnect nie usuwa ostatnich workerów, projektów, workspace'ów
ani wątków niedostępnego domu (`client-state/linked-snapshot.ts`). Wątki pozostają przygaszone
i Read-only, otwierają się z lustra; wysyłanie i steering są wyłączone z powodem.
Pickery zachowują opcje offline: akcje wymagające partnera są wyłączone, a filtr projektu
nadal pozwala czytać jego wątki. Jawny snapshot domu, usunięcie i unlink uzgadniają
usunięcia. Okno historii `WatchThread.page_size` także wysyła lokalny seed od razu,
zanim liveness rozpozna nieodpowiadające łącze. Katalogi modeli, botów i harmonogramów
odświeżają zainteresowane ustawienia po `linked_read_completed`. Katalog modeli workera jest
czytany raz na parowanie (albo pochodzi z preloadu listy), potem zastępują go `OverviewUpdate.models`
ze strumienia; ponowny wybór workera ani nowy kompozytor nic nie czytają. Po przerwie w strumieniu
katalogi w użyciu czytają się raz ponownie.

Odczyty ekranów Settings (`useSettingsResource`) są współdzielone w parowaniu: klucz to nazwa
RPC i zakres (`GetComputers`, `ListModels:<worker>`), ekrany z tym samym kluczem dzielą wartość
i żądanie. Zdarzenia overview unieważniają je po nazwie (`@canopy/domain/shared-query-events`);
ekran otwarty później użyje wartości młodszej niż 30 s. Edytory kopiują dane do szkicu przy
otwarciu, więc odświeżenie z innego urządzenia nie niszczy niezapisanych zmian.

## Android emulator: lokalny development build

1. Zainstaluj Android Studio, JDK 17 oraz Android SDK Platform 37 i Build Tools 37
   wymagane przez Expo 58; obraz emulatora może mieć niższe API (sprawdzany AVD: 36.1).
   Włącz wirtualizację/KVM. W SDK Manager zainstaluj też Command-line Tools (latest),
   Platform-Tools i Android Emulator; ustaw `ANDROID_HOME` i dodaj `platform-tools`
   oraz `emulator` do PATH zgodnie z dokumentacją Expo. Uruchom AVD z Device Manager.
2. W root repo wykonaj `bun install`, następnie:

   ```bash
   cd apps/mobile
   CANOPY_DEV_HTTP=1 bunx expo run:android
   ```

   Polecenie generuje projekt natywny, buduje debug/development client i instaluje go
   w emulatorze. Późniejsze zmiany JS: `bunx expo start --dev-client --clear`, potem `a`.
3. Dla gatewaya w tailnecie użyj HTTPS URL Serve. Emulator musi mieć do niego trasę
   (Tailscale w emulatorze albo poprawnie działająca sieć hosta); nie zakładaj, że każdy
   AVD automatycznie dziedziczy DNS/VPN hosta. Ręcznie wklej URL i kod, bo skan kamery
   emulatora nie jest potrzebny.
4. Dla throwaway gatewaya uruchomionego **na tym samym hoście co AVD** można użyć
   adresu `http://10.0.2.2:7444`. To alias hostowego loopback Android Emulator,
   nie adres zdalnego serwera. Bazowy manifest blokuje cleartext, ale standardowy
   manifest **debug** Expo nadpisuje go dla połączeń z Metro. Zwykły `run:android`
   wystarcza dla emulatora; jawny lokalny wariant bazowej konfiguracji można wygenerować tak:

   ```bash
   CANOPY_DEV_HTTP=1 bunx expo prebuild --clean --no-install --platform android
   CANOPY_DEV_HTTP=1 bunx expo run:android
   ```

   W Pair wpisz `http://10.0.2.2:7444` i kod z web. Kod można wygenerować z URL Serve
   w QR, a sam adres zmienić ręcznie. Klient dopuszcza HTTP tylko w JS development,
   wyłącznie `localhost`, `127.0.0.1`, `[::1]` i `10.0.2.2`, niezależnie od manifestu debug.
   Nie używaj tej flagi dla
   buildów dystrybucyjnych ani danych live. Przy powrocie do HTTPS wygeneruj CNG ponownie
   bez flagi. Zwykłe `localhost` wewnątrz emulatora oznacza emulator.
5. W web wybierz **Pair a phone**, a w aplikacji potwierdź dane. Lista wątków powinna
   pojawić się po snapshot overview; otwarcie wątku rozpoczyna WatchThread.

## Android telefon fizyczny

Zainstaluj i włącz Tailscale na telefonie. Na komputerze z Android SDK podłącz telefon
przez USB, włącz USB debugging i użyj `bunx expo run:android --device` z `apps/mobile`.
Alternatywnie zbuduj APK w EAS profilem development (poniżej), pobierz i zainstaluj APK.
W Pair użyj adresu HTTPS Serve, nie `10.0.2.2`.

Development client potrzebuje też dostępu do Metro. Dla telefonu w tej samej sieci
`bunx expo start --dev-client --lan`; przy zdalnym hoście można wpisać w launcherze
`http://TAILSCALE_IP_KOMPUTERA:8081` i udostępnić port Metro **tylko w tailnecie**.
Adres Metro i adres gatewaya to dwa różne połączenia. Nie używaj publicznego tunelu/Funnel.

## iPhone i iOS simulator

1. Dla lokalnego builda potrzebny jest Mac z Xcode, Command Line Tools i CocoaPods.
   Z root wykonaj `bun install`, a z `apps/mobile`:

   ```bash
   bunx expo run:ios --device
   ```

   Wybierz podłączony iPhone i skonfiguruj signing, jeśli Xcode o to poprosi.
   Dla simulatora na Macu użyj `bunx expo run:ios`. Przy lokalnym gatewayu HTTP:
   `CANOPY_DEV_HTTP=1 bunx expo run:ios`, adres `http://127.0.0.1:7444`.
   Na iOS flaga nie zmienia ATS (`NSAllowsArbitraryLoads: true`, patrz wyżej); HTTP dopuszcza kod klienta.
   SDK 58 generuje deployment target iOS 16.4.
2. Bez lokalnego Maca można zbudować klienta w EAS. Potrzebne są konto Expo i
   Apple Developer do wewnętrznej dystrybucji na fizyczny iPhone. Z `apps/mobile`:

   ```bash
   bunx eas-cli login
   bunx eas-cli init
   bunx eas-cli device:create
   bunx eas-cli build --profile development --platform ios
   ```

   Zarejestruj UDID iPhone'a przez link z `device:create`, potem zainstaluj build
   z linku EAS na tym urządzeniu. Jeśli CLI nie potrafi zapisać projectId w dynamicznym
   configu, wpisz identyfikator podany przez `eas init` w `app.json` jako
   `expo.extra.eas.projectId`; `app.config.ts` zachowuje tę konfigurację.
3. Projekt EAS to `@itsol/canopy-mobile` (`owner` i `extra.eas.projectId` w `app.json`); build
   wymaga konta w organizacji itsol albo jej tokenu `EXPO_TOKEN`, który trzymamy poza repo.
   Samodzielny APK do testów z nightly (bez Metro, połączenie HTTPS z przypiętym
   certyfikatem): najpierw z katalogu repozytorium uruchom
   `bash scripts/mobile-version.sh v0.2.0-nightly.105` (podaj tag budowanego wydania),
   potem z `apps/mobile` uruchom `bunx eas-cli build --profile preview --platform android`. Profil
   `preview` buduje na Androidzie APK, a EAS trzyma klucz podpisu, więc kolejne APK
   instalują się jako aktualizacja.
   Dla development buildu APK użyj `bunx eas-cli build --profile development --platform android`.
   Profile `development` ma `developmentClient: true` i `distribution: internal` dla
   obu platform. Dla builda EAS do iOS Simulator użyj `development-simulator` i zainstaluj
   wynik na Macu; nie instaluje się go na iPhonie.
   Profile development ustawiają `CANOPY_DEV_HTTP=1` dla lokalnych testów. Preview/production
   nie ustawiają tej flagi i wymagają HTTPS. Kod klienta dodatkowo dopuszcza HTTP tylko
   w JS development i tylko dla adresów lokalnych wymienionych wyżej.
4. Włącz Developer Mode na iPhonie, jeśli system o to poprosi. Uruchom Metro:
   `bunx expo start --dev-client --lan` w tej samej sieci co telefon lub wpisz
   `http://TAILSCALE_IP_KOMPUTERA:8081` w development launcherze. Włącz Tailscale
   na iPhonie i użyj w Canopy **HTTPS** Serve z poprawnym certyfikatem.
5. W web otwórz **Settings → Devices → Pairing → Pair a phone**. W Canopy zeskanuj QR
   (zgoda na kamerę jest potrzebna tylko przy skanowaniu) lub wklej kod i adres.
   Potwierdź nazwę i adres, a następnie **Pair this phone**.

Nie utrzymujemy ręcznie `android/` i `ios/`. CNG generuje je z konfiguracji i pluginów,
katalogi są w `.gitignore`; po zmianie natywnego modułu/configu potrzebny jest nowy build.
Samo przejście Metro/OTA nie doda modułu natywnego do istniejącej aplikacji.

Przy buildzie iOS ustaw locale UTF-8 (`LANG=en_US.UTF-8`, `LC_ALL=en_US.UTF-8`)
i używaj zgodnych wersji CocoaPods, Ruby i `ffi`. Błąd `avdmanager ENOENT`
oznacza brak Command-line Tools pod `$ANDROID_HOME/cmdline-tools/latest/bin`,
nawet jeżeli sam obraz AVD jest już zainstalowany.

## Wydania mobilne: TestFlight i OTA

Workflow `Mobile release` (`.github/workflows/mobile-testflight.yml`) obsługuje wydania
`Release` (`dev` → `nightly`, `next` → `beta`, `main` i stabilne tagi → `stable`).
Zwykle uruchamia go zdarzenie `workflow_run`. Przy wydaniu zleconym przez bota końcowy
job Release przekazuje bezpośrednio `release_run_id` do Mobile release na `dev`.
W obu przypadkach przed checkoutem workflow potwierdza sukces całego Release i joba `release`
przez API (`actions: read`). Pobiera SHA, gałąź i zakres z artefaktu `release-revision`
tego konkretnego przebiegu. Po checkoucie sprawdza tag dokładnie na źródłowym SHA.
Dla pełnego wydania wymaga sukcesu `publish-desktop`. Nightly wyłącznie mobilne rusza po rezerwacji
tagu i ma numer dostępny w Expo. [Zasady zakresu wydań](release.md#wydania-aplikacji-mobilnej)
Uwzględnia to ręczny `expected_sha` Release, który może różnić się od `workflow_run.head_sha`.
Cykl Release bez nowej publikacji pomija EAS oraz instalację zależności. Ręczny dispatch na `dev`
z `release_run_id` powtarza te same kontrole dla wskazanego Release. Bez tego parametru wymaga
wydanego HEAD na gałęzi wydania lub tagu. Opcja `force` omija tylko sprawdzenie zmienionych ścieżek,
nie zgodność runtime, kanał ani deduplikację. Nie wysyła nieotagowanych commitów.

Planner `scripts/mobile-release.sh` porównuje commit z ostatnim ukończonym buildem iOS lub
nowszym kompletnym OTA dla jego runtime. Ocenia zmiany w `apps/mobile`, pakietach
`contracts`, `domain`, `ui`, głównym `package.json`, `bun.lock`, workflow i skryptach
wydania. W `apps/web/static/channels` uwzględnia kafelki `icon-256.png` dołączane
do bundla oraz ikonę Expo, warstwy adaptacyjne i splash publikowanego kanału.
Uwzględnia także projekt `.icon` publikowanego kanału wraz z warstwą SVG.
Brak zmian w tych plikach pomija wydanie mobilne. Brak znanego punktu odniesienia
wymusza ocenę runtime.

`expo-updates` ma `runtimeVersion: { policy: "fingerprint" }`. SDK 58 używa presetu `balanced`
(`fingerprint.config.js`): wersja marketingowa i numer buildu nie zmieniają runtime, ale SDK,
zależności natywne, konfiguracja natywna i źródła lokalnych modułów Swift/Kotlin już tak.
Expo hashuje zawartość projektu `.icon` wyłącznie dla iOS. Hook usuwa powtórzoną
ścieżkę do niego z hasha wspólnej konfiguracji.
Na Androidzie do hasha warstwy pierwszego planu wchodzą także bajty ikony
monochromatycznej danego kanału oraz wspólnej ikony powiadomień. Zmiana
którejkolwiek z tych masek zmienia tylko runtime Androida. JS, teksty i zgodne
assety mogą trafić przez OTA.

1. Planner wywołuje `scripts/mobile-version.sh <tag>`, który wpisuje wersję marketingową
   do roboczego `app.json`, a pełną wersję wydania do `canopy-version.json`. Następnie oblicza osobny
   fingerprint iOS/Android przez `eas fingerprint:generate --build-profile …`. Build i publikacja
   korzystają z tego samego środowiska EAS `production`, niezależnie od kanału.
2. Wyszukuje ukończone buildy po kanale i `runtimeVersion`. Zgodny iOS store build oznacza OTA
   zamiast nowego buildu. Brak zgodnego iOS oznacza pełny build i wysyłkę do TestFlight przez
   profil submit `production` tylko dla nightly i stable. Beta pomija build i wysyłkę także przy
   ręcznym dispatchu z `force`; nowy runtime bety wymaga ręcznego buildu.
   Aktywny build tego runtime blokuje kolejne zlecenie.
3. Jeśli choć jedna platforma ma zgodny build, osobny publisher wysyła niepodpisane OTA przez
   `eas update --channel … --platform all --environment production`. Android nie wymusza buildu
   iOS. Gdy zmieniło się wyłącznie native iOS, zgodny Android nadal może otrzymać OTA.
4. **APK nigdy nie powstaje automatycznie.** Po zmianie runtime Androida maintainer buduje go
   ręcznie. OTA dla nowego runtime nie zaktualizuje APK ze starym runtime.
5. Globalna kolejka nie anuluje publikacji. Planner pomija wydane SHA i ich starszych przodków,
   aktywne buildy oraz OTA o dokładnie tej samej wiadomości `Canopy <tag> (<pełny SHA>)` dla obu
   runtime na właściwej gałęzi, z pominięciem rollbacków. Podpis nie jest warunkiem deduplikacji.
   Błędy zapytań EAS zatrzymują planowanie. Nieudany/anulowany build można ponowić;
   niepełna publikacja OTA jest ponawiana jako kompletna grupa obu platform.

**Pierwsze wydanie po dodaniu `expo-updates` wymaga pełnego buildu natywnego.** Dotychczasowe
instalacje nie mają modułu. OTA zaczyna działać od kolejnej zmiany wyłącznie JS,
po instalacji nowego IPA lub ręcznie zbudowanego APK.

Usunięcie konfiguracji podpisu również zmienia fingerprint i wymaga pełnego buildu natywnego.
Build iOS wysłany do TestFlight z `nightly.104` zawiera certyfikat z PR #357 i przyjmuje tylko
podpisane OTA. Nie otrzyma niepodpisanych aktualizacji; trzeba zastąpić go nowym IPA.

### Kanały i uruchamianie aktualizacji

| Kanał | Gałąź | Profil iOS/TestFlight | Ręczny profil APK |
|---|---|---|---|
| `nightly` | `dev` | `production` | `preview` |
| `beta` | `next` | `production-beta` (tylko ręcznie) | `preview-beta` |
| `stable` | `main` | `production-stable` | `preview-stable` |

Kanał jest wpisany do binarki; nie ma przełącznika kanału w aplikacji. Każdy kanał EAS musi
wskazywać wyłącznie własną gałąź aktualizacji o tej samej nazwie. Planner odrzuca aliasy,
wstrzymane kanały i rollouty; nie przepina ich automatycznie. **Nie mapuj `beta`/`stable` do
`nightly`**, nawet przy tym samym fingerprint. Development client służy do pracy z Metro,
nie jest instalacją przypisaną do kanału wydania.

Obok nazwy Canopy w nagłówku sidebara widnieje kafelek kanału o boku 32 dp,
dopasowany do widocznej wysokości nazwy i podpisu w domyślnej skali tekstu.
Podczas parowania kafelek 44 dp stoi obok nazwy aplikacji i podpisu. **Stable** ma
ciemnozielone drzewo na szałwiowym tle, **Beta** kasztanowe drzewo i dwa liście
na bursztynowym tle, **Nightly** lawendowe drzewo z księżycem i gwiazdami na
ciemnym fiolecie, a **Dev** jasny obrys drzewa na niebieskiej siatce. W nagłówku
pod nazwą Canopy widnieje odpowiednio etykieta Beta, Nightly lub Dev. Stable
pokazuje samą nazwę wyśrodkowaną obok kafelka o tym samym rozmiarze.

Znak wodny jest wyrównany do prawej krawędzi nagłówka, za nazwą Canopy,
przełącznikiem Threads/Bots i polem wyszukiwania. Rysunek stopniowo zanika,
aż przy dolnej krawędzi nagłówka staje się całkowicie przezroczysty. Jego obszar
dopasowuje się do wysokości kontrolek poniżej górnego bezpiecznego marginesu.
Gradient tła zaczyna się przy górnej krawędzi ekranu i zanika 88 dp poniżej
bezpiecznego marginesu. Kolory i krycie są [wspólne z webem i desktopem](release.md#ikony-kanałów).
Listy wątków i botów mają jednolite tło już od pierwszego wiersza. Etykieta
nieaktywnej zakładki i podpowiedź w polu wyszukiwania mają zwiększony kontrast w obu schematach
kolorów. W jasnym schemacie ciemniejsze są także podpisy wierszy. Grafika działa
offline zarówno na ekranie listy, jak i w układzie z dwiema kolumnami.

`updates.checkAutomatically: ON_LOAD` sprawdza aktualizacje na zimnym starcie.
`fallbackToCacheTimeout: 0` uruchamia od razu ostatni lokalny bundle (także offline);
pobieranie trwa w tle, a pobrany bundle działa od następnego zimnego startu.
Po zakończeniu procedury Expo telefon sprawdza OTA także podczas używania aplikacji
oraz po powrocie do niej, gdy od ostatniego sprawdzenia lub pobrania minęło 15 minut.
Po błędzie obowiązuje ta sama przerwa. Aplikacja pobiera wykryte zgodne OTA oraz obsługuje
dyrektywę powrotu do wbudowanego bundle'a. Pobrany pakiet czeka na następny zimny start.
Sprawdzanie działa także bez parowania. Nowe próby są wstrzymane w tle i po pobraniu aktualizacji.
W Settings → App updates akcja „Check for updates” sprawdza OTA telefonu
(`checkForUpdateAsync`) oraz aktualizacje po stronie gatewaya. Wiersz telefonu pozwala
pobrać OTA (`fetchUpdateAsync`) i jawnie je zastosować (`reloadAsync`).
„Apply next launch” odkłada restart; aplikacja nigdy nie restartuje się
automatycznie w trakcie pracy. Próba zastosowania przy niewysłanym tekście, plikach
(także w trakcie uploadu), niewysłanym cytacie, edycji kolejki lub wpisywaniu sekretu odkłada aktualizację
do następnego uruchomienia. Rejestr przechowuje wyłącznie funkcje sprawdzające zajętość,
bez treści szkiców; uwzględnia też kompozytory pozostawione pod Settings.

Ikona aktualizacji w pasku bocznym, odnośnik w Workers i szczegóły przerwy gatewaya
otwierają Settings → App updates (`/settings/app-updates`). Przy parowaniu z aplikacją
desktopową jej wiersz obejmuje również dołączony gateway i worker. Akcja Update pyta o restart tego komputera,
pokazuje znane aktywne tury jego workera i wyjaśnia automatyczne odzyskanie połączenia.
Ten sam rejestr niewysłanej pracy blokuje żądanie przed potwierdzeniem oraz przed
wysłaniem. Komputer używa istniejącego journalu `RemoteAppUpdate`, czeka na idle,
ogłasza przerwę gatewaya i raportuje wynik po restarcie. Starsza aplikacja lub
gateway bez capability pokazuje instrukcję jednorazowej aktualizacji w oknie komputera.
App updates pokazuje licznik dostępnych aktualizacji i przycisk **Update Canopy** dla kroków, które
Canopy może wykonać. Podczas startu i zamykania gatewaya ekran pokazuje bieżący
stan, wstrzymuje akcje instalacji i sam odświeża odczyt.
Wiersz workera dostarczanego z aplikacją desktopową korzysta
ze stanu i kanału aktualizacji aplikacji, również gdy sam worker jest rozłączony.
Jeśli aktualizacje wymagają ręcznej instalacji, nagłówek pokazuje
„Manual updates available”. Wiersz zachowuje zainstalowaną wersję i znany cel.
Instrukcja instalacji lub rozwijany powód błędu pojawia się pod wersjami.
Aktualizacja telefonu ma osobną akcję w swoim wierszu. Gdy plan opróżni się
przed wysłaniem **Update Canopy**, aplikacja odświeża stan po odpowiedzi gatewaya.
App updates pokazuje postęp i szczegóły przebiegu oraz pozwala ponowić błędne kroki.

Domyślnie worker czeka na zakończenie aktywnej pracy. Administrator widzi **Update now**
także podczas zbiorczej aktualizacji Canopy, jeśli gateway udostępnia
`forceUpdateCommandId` dla lokalnego workera w stanie `waiting_idle`. Potwierdzenie
dotyczy tylko tego polecenia. **Cancel** pozostawia aktualizację w trybie oczekiwania.
**Update now** przerywa aktywne wątki workera wraz z zagnieżdżonymi subagentami,
również na innych workerach. W katalogach roboczych mogą pozostać niedokończone zmiany.
Po udanej aktualizacji Canopy automatycznie wysyła wiadomość do tych przerwanych
wątków, które mogą wznowić pracę. Prosi agentów o sprawdzenie postępów przed kontynuacją.

W **Workers → Agent CLIs** można zmienić harmonogram sprawdzania i przejść do raportów konkretnego workera. Wiersz pokazuje nazwę profilu, znak agenta, metodę instalacji i wersje. Szczegóły błędu i wyjście instalatora są rozwijane osobno dla każdej instalacji. **Update all** przy nazwie agenta obejmuje dostępne instalacje tego produktu. **Update all CLIs** przekazuje dokładny identyfikator workera, profilu ACP, źródła i docelową wersję z każdego wybranego raportu. Obie akcje zbiorcze obejmują natywny CLI tylko wtedy, gdy trasa obsługuje aktualizację wyłącznie do nowszej wersji. Na starszym workerze można użyć pojedynczego **Update**. Dla Pi ekran rozpisuje wersje silnika i adaptera. Restart własnej
aplikacji komputera w ramach **Update Canopy** wymaga takiego samego potwierdzenia jak
indywidualna aktualizacja. To zmiana JS/TS bez nowych modułów,
uprawnień ani konfiguracji natywnej; fingerprinty pozostają granicą zgodności OTA.

Wiersz pokazuje kanał, skrócone ID działającego OTA, datę oraz wersję docelowego JS
z `manifest.extra.expoClient.extra.canopyVersion`. Wbudowany bundle ma status `Bundled`,
klient developerski `Development build` bez akcji aktualizacji. „Read release notes”
odczytuje treść dokładnego tagu ze statycznego indeksu GitHub Pages, tego samego źródła
co changelog desktopu. Cache, ETag i fallback z backoffem opisuje
[updates.md](updates.md#release-i-mirror). Limit sprawdzeń aplikacji komputerów ma
neutralny stan „Checks paused” z czasem wznowienia.
Nie zastępuje jej nowszym wydaniem kanału, które może nie być zgodne z runtime telefonu.
Przy rollbacku lub braku metadanych pokazuje brak notatek i link do wydań;
błąd sieci pozwala ponowić odczyt.

### Wersja działającego bundle

`apps/mobile/canopy-version.json` jest źródłem mobilnej stałej `CANOPY_VERSION`
(`src/version.ts`). Metro umieszcza wartość bezpośrednio w JS zarówno dla iOS, jak i Androida.
Nie korzystamy tu z `process.env.CANOPY_VERSION`: Metro nie wstrzykuje tej zmiennej,
a zdalny build EAS nie dziedziczy lokalnego środowiska workflow. EAS kopiuje zmodyfikowane
pliki drzewa roboczego, więc build natywny oraz `eas update` dostają tę samą pełną wersję,
np. `0.2.0-nightly.105`, `0.2.0-beta.3` lub `0.2.0`. `app.config.ts` pokazuje ją także
w `expo.extra.canopyVersion`; `bunx expo config --type public` pozwala sprawdzić przygotowanie.

Settings pokazuje wersję działającego JS, również po OTA; nie odczytuje wersji natywnej
zainstalowanego IPA/APK. Wiersz telefonu w App updates pokazuje kanał i tożsamość aktualizacji.
Mobilny klient nie wykonuje sprawdzeń `WORKER_LINK_PROTOCOL`; wersje gatewaya i workerów
w ich ustawieniach pochodzą z odpowiedzi gatewaya, nie z wersji telefonu.

Ręczny APK korzysta z tego samego przygotowania (polecenia z katalogu repozytorium):

```bash
bash scripts/mobile-version.sh v0.2.0-nightly.105
cd apps/mobile
bunx eas-cli build --profile preview --platform android
```

Na checkoutcie tagu podaj dokładnie ten tag, a na `dev` tag wydania, które świadomie budujesz.
Dla beta/stable wybierz odpowiednio `preview-beta`/`preview-stable`. Lokalny build developerski
ma `0.0.0-dev` z commitowanego pliku; po przygotowaniu wydania przywróć go poleceniem
`bash scripts/mobile-version.sh dev` lub odtwórz oba pliki przez
`git restore -- apps/mobile/app.json apps/mobile/canopy-version.json`. Skrypt tylko zapisuje
pliki, nie publikuje, nie taguje i nie commitowuje zmian.

Numer wydania nie jest wejściem natywnego fingerprintu: plik JSON jest źródłem JS,
a preset `balanced` SDK 58 pomija wersję marketingową i numer buildu. Hook w
`fingerprint.config.js` usuwa wyłącznie `extra.canopyVersion` z hashowanej konfiguracji;
pozostałe pola `extra` nadal wpływają na runtime.
Przy zmianie przygotowania numeru wydania lub reguł fingerprintu porównaj wyniki
`bunx expo-updates fingerprint:generate` dla dwóch różnych tagów. Użyj `--platform ios`
lub `--platform android` dla platform objętych zmianą. Sam wybór tagu ma pozostawić
hash bez zmian, aby wersja JS działała z istniejącą binarką przez OTA.

### Niepodpisane OTA i własny serwer

Na planie EAS Starter publikujemy OTA **bez podpisu kodu**. Podpisywanie w hostowanym EAS Update
wymaga planu Production lub Enterprise. Pierwsza publikacja po PR #357/#360 (przebieg
`42501709806`, `nightly.104`) została odrzucona z komunikatem:

> EAS Update code signing requires a subscription to the EAS Production or Enterprise plan.
> This account (itsol) currently has a subscription to the Starter plan.

Decyzją maintainera usunięto certyfikat, `codeSigningCertificate` i `codeSigningMetadata`
z konfiguracji aplikacji. Publisher nie wymaga klucza prywatnego ani `--private-key-path`.
Sekret GitHub Actions **`EXPO_UPDATES_PRIVATE_KEY` pozostaje w repozytorium jako nieużywany**,
na przyszły powrót podpisywania; workflow go nie odczytuje ani nie przekazuje.

**Zaufanie do aktualizacji opiera się teraz na EAS i HTTPS.** Klient nie weryfikuje niezależnego
podpisu Canopy, więc przejęcie konta EAS lub usługi dystrybucji może pozwolić na podmianę kodu
JS. HTTPS chroni transport, ale nie zastępuje podpisu wydawcy. Podpisywanie wróci wraz
z firmowym serwerem Expo Updates: certyfikat i metadane podpisu wrócą do konfiguracji,
certyfikat do wejść fingerprintu, a nowe binarki będą weryfikować podpisy Canopy.

Granice przyszłej migracji na własny serwer protokołu Expo Updates są dwie: **jedna wartość
`updates.url` w `apps/mobile/app.json`** oraz **jeden skrypt publikacji
`scripts/mobile-publish-update.sh`**. Zastąp URL i implementację publikacji manifestów/assetów
oraz operacje `latest`/`status` tego skryptu, zachowując kanały, runtime i metadane wydania.
Powrót podpisywania wymaga dodatkowo opisanej wyżej konfiguracji certyfikatu i nowych binarek.
Odczyty historii OTA i walidacja kanałów są w tym samym adapterze;
planner nadal używa EAS do inwentarza buildów. Buildy mogą pozostać w EAS. Zmiana URL wymaga
nowej binarki; stare instalacje nadal pytają stary URL, więc utrzymuj go do końca migracji.

W razie wadliwego JS zatrzymaj dalsze publikacje i opublikuj ponownie ostatnią dobrą grupę
na tym samym kanale/runtime przez `eas update:republish --channel <kanał> --group <grupa>`.
Na EAS Starter nie podawaj klucza podpisu. Zmiana natywna wymaga nowego buildu. Wersję
działającego OTA ustala wiersz telefonu w App updates; manifesty i historię grup pokazuje EAS.

- **Aplikacja:** w App Store Connect nazywa się „Canopy Remote”. Ma bundle id
  `tech.itsol.canopy-remote`, ASC app id `6768351426` i zespół `5XWLF3YKWM`.
  Android używa `tech.itsol.canopy_remote`, bo nie dopuszcza myślnika. Zmiana z dawnego
  `app.canopy.mobile` tworzy nową aplikację: stary APK trzeba odinstalować i sparować telefon ponownie.
- **Wersja:** App Store przyjmuje trzy liczby, więc `0.2.0-nightly.84` trafia jako `0.2.0`.
  Workflow wpisuje ją do `app.json` tylko w kopii roboczej. EAS kopiuje drzewo robocze, więc nic nie
  jest commitowane. Numer buildu prowadzi EAS (`cli.appVersionSource: remote`, `autoIncrement`).
  Przy OTA wersja natywna pozostaje wersją zainstalowanego buildu; pełna wersja JS pochodzi
  z `canopy-version.json`, a tag i SHA są także wiadomością OTA.
- **Konto:** sekret repozytorium `EXPO_TOKEN` daje dostęp do organizacji `itsol`.
- **Poświadczenia:** certyfikat dystrybucyjny i profil provisioningowy trzyma EAS. Pierwszy raz
  tworzy je interaktywnie ktoś z dostępem do zespołu Apple:
  `bunx eas-cli credentials -p ios` w `apps/mobile`, profil `production`. Wysyłkę do App Store
  Connect obsługuje klucz API podpięty do aplikacji w Expo. Gdy certyfikat albo profil wygaśnie,
  build w CI kończy się błędem `Credentials are not set up`. Wtedy trzeba je odnowić tą samą
  komendą.

## Panel bota i historia rutyn

Dotknij nazwy lub awatara w prywatnej rozmowie. W **Bot details** wybierz
pytanie lub prośbę o zgodę z **Waiting for you**, żeby przejść do karty w czacie.
W **Delegated threads** widać do trzech wątków z projektem i stanem oraz postęp,
jeśli agent udostępnia zadania. Można rozwinąć listę do 20 pozycji i otworzyć wątek.

**Routines** pokazuje do trzech rutyn w kolejności najbliższego terminu i pozwala rozwinąć pozostałe.
Wstrzymane są na końcu. **Add routine** otwiera [formularz prośby](bots.md#rutyna-z-odpowiedzi-bota)
bez cytatu. **View history** otwiera [historię rutyny](bots.md#historia-rutyny).
Najnowszy przebieg jest rozwinięty. **Show older runs** wczytuje kolejną stronę,
a **Routines** w nagłówku wraca do panelu. Starszy gateway może pokazać tylko
liczniki wątków i pozostawić zdarzenia rutyn w rozmowie.

Panel pozwala wstrzymać, wznowić i usunąć rutynę oraz anulować przypomnienie.
Usunięcie rutyny wymaga potwierdzenia. Akcje są dostępne wyłącznie przy aktywnym
odczycie rozmowy i dostępnym domu.

## Interfejs zgodny z web

Notki **Changed on two computers** używają wspólnej prezentacji
`@canopy/client-state/config-notice`, tak jak web. Nazwy pól, czytelne wartości, informacja
o właścicielu zachowanej wartości oraz akcje Restore/Dismiss i wybór wersji są wspólne
dla wszystkich rodzajów konfiguracji. Połączenie instancji pokazuje jeden wiersz
**Connects with**; sekrety pozostają opisane jako **A different key**. Mobile wykonuje
`ManageConfigNotice` i odświeża element oraz ustawienia również po częściowym powodzeniu
akcji zbiorczej. Błąd wskazuje zastosowanie wartości na komputerze i możliwość ponowienia
lub zmiany w ustawieniach. To zmiana JS zgodna z OTA, bez nowych wejść fingerprintu.

Settings → GitHub ma tę samą obsługę kont co web/desktop: wybór domu, device flow
z kopiowaniem kodu i otwarciem zweryfikowanego adresu, stany oczekiwania/sukcesu/
wygaśnięcia/odmowy/anulowania, katalog instalacji i repozytoriów, Install Canopy,
Manage repositories oraz Disconnect z potwierdzeniem. Domyślnie konto łączy się przez GitHub App.
W katalogu repozytoriów **Edit agent access** otwiera wybór projektów i botów z komputera
konta. Zapis z pustym wyborem odbiera dostęp. Osobne **Allow changes on GitHub** pozwala
na zapis w ramach istniejących reguł zatwierdzania. Domyślnie to pole jest wyłączone.
**Repositories with agent access** pozwala ograniczyć lub usunąć wcześniejsze granty,
również po usunięciu repozytorium z instalacji. W Settings → Connectors przycisk GitHub
prowadzi do Settings → GitHub. Istniejące konta MCP nadal można edytować w Connectors.
Sekcja **Advanced connections** udostępnia jawny wybór PAT oraz dodawanie konta MCP na bieżącym komputerze.
`features/github/ConnectGitHub` jest osadzone także przy operacjach PR;
sukces logowania niczego nie publikuje. SecureStore zachowuje wyłącznie identyfikatory
próby/żądania przypisane do parowania i domu, bez kodu urządzenia ani tokenów GitHub.
AppState wstrzymuje odpytywanie w tle; powrót odświeża stan i katalog.
Zmiana używa już obecnych Clipboard, Linking, Crypto i SecureStore; nie zmienia
konfiguracji natywnej ani zależności. [Projekt i kontrakty](github.md).

Summary, Timeline, Code, review, lifecycle i metadane PR używają tych samych kontraktów co web.
Picker reviewerów oblicza różnicę zaznaczonych requestów; re-request jest osobną ikoną.
Checki, jobs i nagłówek logu mają ikonowe akcje re-run failed/all/job i cancel run.
Arkusz pokazuje run/attempt/SHA, skutki dla zależnych jobów i deploymentów oraz potwierdzenie cancel.
Accepted oznacza przyjęcie zlecenia; watch/polling dostarcza stan queued/in-progress.
Wyłączona akcja wyjaśnia brak praw lub zewnętrznego dostawcę CI. Utrata połączenia nie kolejkuje zapisu.

Menu bota (przycisk lub długie przytrzymanie
wiersza) obsługuje przypinanie, edycję, archiwizację, usuwanie i przenoszenie.
Po potwierdzeniu usunięcia przez gateway klient usuwa bota ze wspólnej listy.
Jeśli jego rozmowa jest otwarta, telefon wraca do listy Bots, a szeroki układ
pokazuje w prawym panelu wybór rozmowy. Usunięcie innego bota pozostawia otwartą rozmowę.
Sekcja **Archived chats** zawiera zarchiwizowane prywatne rozmowy i grupy.
Menu prywatnej rozmowy pozwala ją przywrócić. Historię zarchiwizowanej grupy można odczytać.

Kreator podpowiada model z katalogu dostępnych instancji. Gdy workery tej samej instancji oferują różne modele,
wybiera wspólny model lub przypina bota do workera z odpowiednim katalogiem. W **More options** można zmienić oba wybory. Walidacja nazwy (w tym duplikatów)
i normalizacja koloru `#RGB`/`#RRGGBB` są wspólne z kreatorem web w `client-state/bot-draft`.
Gateway nadal waliduje zapis. Zwykła karta zgody bota oferuje **Change approval policy**
przez istniejący `UpdateBot`; zmiana polityki nie stanowi odpowiedzi na kartę.

Telefon pokazuje szczegóły każdego importu (`GetImportRun`), błędy pozycji i akcję
**Open thread**. Nowe pozycje biblioteki sugerowane przez gateway są zaznaczone;
konflikty i kopiowanie sekretów wymagają osobnego wyboru. **Import CLI threads**
w szczegółach lokalnego workera i pustej liście wątków otwiera import tego komputera.

**Move to a computer** w akcjach lokalnego wątku i ustawieniach bota otwiera
podgląd przeniesienia pojedynczej rzeczy. Telefon wybiera bezpośrednio połączony,
dostępny komputer i docelowy workspace projektu, śledzi trwały przebieg i otwiera
nowy identyfikator. Gateway sprawdza dom, placement i dostępność ponownie przy starcie.

Ustawienia providera oferują **Move to a proxy** dla połączenia zapisanego
w zmiennych środowiska. Telefon przekazuje nazwę i rewizję; zapisany sekret
przenosi wyłącznie gateway.

Przy dodawaniu źródła skilla lub marketplace’u aplikacja pokazuje wybór konta tylko wtedy,
gdy dla wpisanego repozytorium jest dostępne pasujące połączenie. Użytkownik może też wybrać
dostęp publiczny. Zmiana źródła lub konta wymaga podglądu zgodnego z bieżącym wyborem.
Przy sprawdzaniu zapisanego źródła gateway korzysta z przypisanego mu konta.
Dla połączenia z **Settings → GitHub** sprawdza także numeryczne ID repozytorium.
Przy imporcie skilla z publicznej witryny HTTPS telefon korzysta z tej samej ścieżki
podglądu i potwierdzenia co web. Podgląd pokazuje adres witryny i pobrane pliki do zatwierdzenia.

Przegląd środowiska pokazuje podsumowanie zmian, skrypty/pliki wykonywalne,
usunięte pliki oraz obie wersje treści. Przy wybraniu wersji skilla telefon
pobiera jej niezmienny artefakt przed zatwierdzeniem; błąd pobrania blokuje zapis.

Szczegóły zwykłego projektu tego gatewaya mają grupę **Secrets**
(`ProjectSecrets`, `ProjectSecretForm`). Pojawia się, gdy `GetClientCapabilities.methods` zawiera
`ListProjectSecrets`; projekt połączonego komputera i No project jej nie mają.
Wiersze pokazują nazwę i czas `updated_at` z `ListProjectSecrets`, trzymane w pamięci
współdzielonego odczytu ustawień. **Add secret** otwiera arkusz z nazwą i wartością.
Wiersz otwiera arkusz z **Replace value** oraz **Delete secret…**. Usunięcie
potwierdza okno „Delete secret?” (`confirmAction`). Nazwę i rozmiar sprawdzają wspólne reguły
`PROJECT_SECRET_NAME_PATTERN` i `PROJECT_SECRET_MAX_BYTES` z `@canopy/domain`.
Pole wartości ma `secureTextEntry`, bez autofill, korekty i sugestii. Wartość jest
w refie i natywnym polu, nigdy w stanie React, snapshotach, szkicach ani diagnostyce.
Wysłanie, zamknięcie arkusza i przejście aplikacji w tło ją czyszczą, a blokada aktualizacji chroni wpisywanie.
Pole z `secureTextEntry` nie może być wielowierszowe i może gubić znaki nowej linii przy wklejaniu.
**Paste value** czyta schowek przez `expo-clipboard` bezpośrednio do refu i zachowuje wartość
dokładnie, także wielowierszową. Pole pokazuje wtedy „Value pasted” i **Clear value**. Podpowiedź
pod polem kieruje wartości wielowierszowe do Paste.
`PutProjectSecret` i `DeleteProjectSecret` cofają przydziały tej nazwy w wątkach
([secrets.md](secrets.md)). Aktywny grant z niepustym `ThreadSecret.project_secret`
pokazuje nazwę i etykietę „Project secret”, a Revoke kończy dostęp tylko w tym wątku.

Nad Secrets jest grupa **Logins** (`ProjectLogins`, `ProjectLoginForm`), gdy
`GetClientCapabilities.methods` zawiera `PutProjectLogin`. Arkusz ma te same pola co web
([ui-api.md](ui-api.md#sekrety-projektu)). Hasło i klucz kodu jednorazowego są w refach
i polach `ProjectSecretValueField`, nigdy w stanie React. Zapisany kod można zastąpić nowym
kluczem albo usunąć przełącznikiem **Remove one-time code**. Usunięcie loginu potwierdza
okno „Delete login”. Prośba o login w trybie Ask each time otwiera ten sam arkusz „Thread
secrets” przyciskiem **Review login request** z akcjami **Allow for this turn** i **Decline**.
Prośba o plik loginu pyta „Give login … to the agent’s commands?”. Aktywna zgoda na login
ma etykietę „Project login · strona for this turn” albo „Project login · file for this turn”.

Prośby o sekret otwierają osobny arkusz „Thread secrets”. Pole jest zawsze zamaskowane,
bez autofill, korekty i sugestii; wysłanie, zamknięcie lub przejście aplikacji w tło
usuwa lokalną wartość. Save securely i Decline korzystają z `AnswerThreadSecret`,
a Revoke z `RevokeThreadSecret`. Szczegóły wątku i arkusz pokazują wyłącznie nazwy
aktywnych grantów i termin wygaśnięcia nadany przez gateway (24 godziny).
Po utracie live lub domu wątku kontrolki są nieaktywne. Gateway weryfikuje właściciela
i ważność urządzenia; bezpośrednie łącze kieruje odpowiedź do domu wątku.
Sekrety nie trafiają do cache draftów, transkryptu ani komunikatów błędów.

Overview uzgadnia projekty, workery i wątki po stabilnym id, także przy powtórzonych
snapshotach partnera i starszych aktualizacjach pojedynczych wierszy. Nowy wątek,
filtr sidebara i domyślne workspace'y używają wspólnego `projectChoices`: jeden
**No project** oraz wspólne projekty według globalnego id lub jednoznacznego origin.
Katalog nadal należy do oryginalnego `workspace.project_id`; scalenie nie zmienia
trasowania ani właściciela. Wybór workera pokazuje jeden wiersz na worker i grupy
komputerów; dla scratch uwzględnia też wyłączone workery bez katalogu scratch.
Osobne projekty o tej samej nazwie mają w szczegółach komputer i workspace.
Settings → Projects scala prezentację, lecz edytuje lokalny rekord i jego ustawienia;
zdalne workspace'y pozostają tylko do odczytu. Lista używa zwartych wierszy z sygnetem,
nazwą, liczbą workspace'ów, komputerami/workerami i skróconymi ścieżkami. Dotknięcie
wiersza otwiera osobny arkusz ze zmianą nazwy, workspace'ami i domyślnymi ustawieniami
nowych wątków, zamiast rozwijać te formularze przy każdym projekcie.

Add project prowadzi kolejno przez wybór workera, źródła (Existing directory,
New project, GitHub repository albo Git URL) i katalogu. Jeden dostępny worker jest
wybrany od razu; Back pozwala go zmienić. Niedostępne workery oraz źródła wymagające
aktualizacji mają wyjaśnienie. Existing directory otwiera bezpośrednio przeglądarkę
z polem ścieżki, przejściem do rodzica i wirtualizowaną listą katalogów; ikona,
nazwa, oznaczenie Git i chevron mieszczą się w jednym wierszu o celu co najmniej
48 dp. Wybrana ścieżka i Add project są w stałej stopce. Tworzenie i klonowanie
mają osobny formularz ze stałą akcją oraz dotychczasowym postępem i anulowaniem
klonowania. Wspólny DirectoryBrowser w formularzach workspace'u jest zwartym polem
otwierającym ten sam picker w osobnym arkuszu, bez zagnieżdżania list w scrollu.
Ścieżki i nawigacja do rodzica respektują separatory workera, także korzenie dysków
Windows. Zmiana dotyczy JS i istniejących komponentów; nie zmienia runtime'u
natywnego ani wymagań fingerprintu. Nazwy komputerów opisują również
workery w ustawieniach. Sekcje pickerów mają stabilne klucze niezależne od nazw.

Pierwszy odczyt danych pokazuje szkielety z `src/ui/Skeleton.tsx`, zgodne z web:
zaokrąglone pola o niskim kontraście i delikatny puls, wyłączony przez systemowe
ograniczenie ruchu. Znane formularze zachowują zamontowane wiersze i wymiary kontrolek;
listy przed poznaniem ich długości używają szkieletów wierszy. `ResourceState` pokazuje
szkielety tylko bez pierwszego wyniku, a podczas odświeżania zachowuje dane. Błędy
i puste stany pozostają tekstem. Workspace’y i domyślne ustawienia projektu współdzielą
jeden zasób z Projects; nie pobierają ustawień osobno dla każdej karty.

### Synchronizacja historii wątków

Pair → Threads/Bots → Thread/Chat, plus Settings i New thread. Lista pokazuje projekt,
worker/katalog, ikonę providera, czas i stan jak web; aktualizuje się przez WatchOverview.
Są wyszukiwanie, filtr projektów i Archived. WatchThread składa
snapshot i delty współdzielonym reducerem `thread-snapshot`. Przełączenie wątku od razu
pokazuje kopię z pamięci, a po restarcie odczytuje ją z prywatnego katalogu
`expo-file-system` (`Paths.cache/thread-snapshots-v1`). System może usunąć cache;
wtedy aplikacja prosi o 12 ostatnich tur i do 72 wpisów. Nie używa współdzielonego storage ani nie
dodaje zależności natywnych. LRU mieści 16 wątków / 64 MiB protobuf na dysku,
maksymalnie 16 MiB na wpis, oraz 16 wątków / 24 MiB w pamięci. Wpisy przekraczające
limit nadal działają online, ale nie są utrwalane. Zapis pliku tymczasowego i rename
chronią przed częściowym odczytem; uszkodzony wpis jest usuwany.

Na ekranie głównym z włączonym modułem Threads telefon wybiera do dogrzewania
4 ostatnie korzenie według filtrów paska, wątki pracujące, nieobejrzane wyniki
i przypięcia, łącznie najwyżej 6. Archiwum jest wykluczone.
Telefon zbiera zmiany listy przez 500 ms, po czym ponownie wybiera wątki do
dogrzewania. Na liście kolejne odczyty dzieli co najmniej 10 s (do 6 na minutę).
Ostatnie korzenie wybieramy według `Last activity` (ostatnia odpowiedź, a przy jej
braku data utworzenia), również gdy lista pokazuje `Created` lub `Custom`.
Ręczna kolejność i pozycja przypięcia nie zmieniają tego wyboru. Przypięcia dołączają
osobno w ramach tego samego limitu. Projekt i zapytanie ograniczają wybór korzeni.

Po otwarciu rozmowy telefon najpierw obserwuje jej kursor. Gdy widoczna rozmowa
jest aktualna i bezczynna przez 5 s, telefon w wolnym czasie JS wybiera najwyżej
dwa inne główne wątki według `Last activity`, niezależnie od filtrów listy.
Pomija wątki usunięte, archiwalne, uśpione, boczne, wątki subagentów oraz
wątki z rozpoczynającą się lub trwającą turą. Przegląda listę porcjami bez
sortowania całości. Po zmianach listy ponawia wybór najwyżej raz na 30 s.
Podczas czytania kolejne dodatkowe odczyty historii dzieli co najmniej 30 s
(do 2 na minutę). Dotyk, edycja szkicu, wysyłanie, odpowiedź agenta, pobieranie
starszych stron lub opuszczenie rozmowy przerywają dodatkową pracę.
Gdy inny ekran zasłania rozmowę w stosie nawigacji, telefon wstrzymuje
jej `WatchThread`, kontrolę postępu i odczyt pytań subagentów. Po powrocie
wznawia synchronizację od ostatniego zastosowanego kursora.

Jeden `WatchThreadHeads` niesie kursory wybranych wątków oraz otwartej rozmowy.
Zmiana zestawu otwiera tylko ten strumień z nowymi ID. `WatchOverview` i strumień
rozmowy pozostają otwarte. Gdy gateway nie obsługuje osobnego RPC, telefon
przekazuje ID w `WatchOverview`. W otwartej rozmowie ogranicza się wtedy do jej ID
i wstrzymuje pobieranie historii pozostałych wątków.

Dla brakującej lub nieaktualnej kopii telefon uruchamia
skończony `WatchThread(sequence=true, background=true)` od checkpointu z tego samego
trwałego cache. Daleki lub brakujący checkpoint dostaje tylko ograniczony ogon
(telefon prosi o 8 tur i do 48 wpisów, starszy gateway może zwrócić do 128 wpisów).
Starsza historia pozostaje stronicowana. Podczas czytania telefon pomija lokalne
kopie innych wątków większe niż 128 KiB i przerywa kodowanie wyniku po przekroczeniu
tego samego limitu.
Limit dotyczy rozmiaru protobuf w cache. Odpowiedź sieciowa może być większa.
Małe kopie czyta z dysku poza kolejką odczytów otwieranych rozmów.
Kolejne partie danych i porcje zapisu czekają na wolny czas JS. Większą historię
można uzupełnić na liście lub po otwarciu wątku.

Zapis zachowuje cały checkpoint, razem ze stronami historii wczytanymi wcześniej,
w limitach cache powyżej. Otwierane widoki korzystają ze wspólnego
`RetainedThreads`: LRU 12 wątków / 12 MiB protobuf, z osobnymi limitami cache powyżej;
snapshoty są współdzielone, dopóki dogrzewanie nie potrzebuje osobnego okna.
Zamontowany ekran jest chroniony przed usunięciem. Po wyjściu lub odświeżeniu w tle
odroczone zadanie przelicza rozmiar i egzekwuje limity.
Świeże okno (wątek odjechał o ponad 256 rekordów) nie zastępuje zachowanego widoku:
strony historii i kursor czytelnika pozostają, a dogrzewanie kontynuuje z własnego
wpisu cache. Powrót pokazuje zachowany widok i wznawia jego kursor przez przyrostowe
partie, bez pełnego snapshotu. Restart po utracie retencji korzysta z trwałego cache.

Lista i rozmowa współdzielą kolejkę z jednym zadaniem naraz.
Zmiany tego samego kursora są scalane, a kolejne wątki mają
rotacyjne pierwszeństwo, żeby ciągły streaming jednego nie blokował pozostałych.
Otwarcie wątku z listy anuluje dodatkowy odczyt jeszcze przed nawigacją.
Przejście aplikacji do stanu `background` lub `inactive`, utrata sieci
lub przerwa w `WatchOverview` zatrzymują kolejkę. Jeśli aplikacja zawiera
moduł SDK 58 `ExpoBattery`, Low Power Mode również zatrzymuje kolejkę.
Bez tego opcjonalnego modułu wykrywanie oszczędzania energii jest niedostępne;
nie dodajemy zależności wymagającej przebudowania aplikacji.

Diagnostics mierzy czas od tapnięcia do rAF z aktualnym ogonem po layout, odsetek
otwarć z checkpointem zgodnym z ostatnim headem, liczbę odczytów w tle i bajty
protobuf w pamięci cache. To proxy JS, nie czas prezentacji natywnego kompozytora;
payload nie oznacza heap/RSS. Cache i zadania pozostają w zakresie parowania oraz
pinu certyfikatu, a unpair zamyka istniejącą ścieżkę zapisu.

Kolejne zapisy tej samej niemutowalnej rewizji współdzielą serializację i trwający
zapis, również przy wyjściu z ekranu. Nowa rewizja, odczyt albo inny wątek
unieważniają to uproszczenie. Błąd dysku pozwala ponowić zapis tej samej rewizji;
unpair nadal od razu zamyka ścieżkę zapisu.
Telefon zleca zapis zmienionej rozmowy co 2 s. Koder zachowuje do 4 MiB bloków
z ostatniej rewizji, poza limitami LRU. Ponownie używa bloku tylko wtedy, gdy
wszystkie jego tury lub wpisy pozostały bez zmian. Jeśli w trakcie zapisu
nadejdzie kilka kolejnych wersji, po jego zakończeniu telefon zapisze najnowszą.
Przy okresowym kodowaniu oraz odczycie z dysku plików większych niż 256 KiB
klient oddaje sterowanie po około 4 ms pracy, na granicy bloku lub pola protobuf.
Pojedynczy blok może zająć więcej czasu. Przy przejściu w tło klient koduje
bez czekania na kolejny timer. Na dysk trafia nadal jeden zgodny plik protobuf
ze spójną historią i kursorem.
Przy rozliczaniu rozmiaru opuszczonego widoku klient korzysta z rozmiaru
tej samej rewizji zapisanego w cache. Gdy rozmiar jest nieznany, bajty uzyskane
przy pomiarze trafiają również do zapisu na dysk.

### Wyświetlanie rozmowy i nawigacja

Lista wątku zaczyna od czterech komórek i dołącza kolejne partiami po trzy,
zachowując okno przewijania o wysokości siedmiu ekranów. Jedna komórka może
zawierać całą turę wraz z poleceniami i odpowiedzią.
Przygotowanie osi czasu zachowuje tablice itemów niezmienionych tur, dzięki czemu
`TimelineTurn` nie buduje ponownie drzewa ich pracy przy delcie innej tury.
Grupowanie dzieci subagenta dopisuje do tablic zamiast kopiować rosnącą grupę.
Pomiary JS i ograniczenia profilowania: [client-performance.md](client-performance.md).

`WatchThread` wysyła `sequence=true` i ostatni atomowy `syncCursor`. Gateway odpowiada
partiami rekordów od ostatniego seq albo ograniczonym oknem według reguł w `ui-api.md`.
Klient zatwierdza checkpoint po atomowym zastosowaniu partii współdzielonym reducerem.
Pierwsza strona wątku obejmuje do 12 tur i 72 wpisów, a kolejne strony
do 24 tur i 128 wpisów. Gateway może dołączyć tury potrzebne jako kontekst
wpisów. Czat bota i wymiana nadal proszą o 50 wiadomości.
Gateway stronicuje tury i ich wpisy niezależnie. Długa tura może wypełnić całą
stronę wpisów, choć telefon zna już kilka wcześniejszych tur. Jeśli przed
granicą wczytanych wpisów jest zakończona tura z pytaniem lub celem i nie ma
jeszcze żadnego jej wpisu, telefon zachowuje ją w pamięci i w wyszukiwarce.
Na liście pokazuje ją po dotarciu do jej wpisów lub po wyczerpaniu historii.
Dzięki temu same nagłówki „Continuing the goal” nie wypychają poza ekran
krawędzi listy, która uruchamia kolejny odczyt. Trwające tury, błędy, polecenia
powłoki i już wczytane odpowiedzi pozostają widoczne.

Podczas przewijania w górę telefon zaczyna pobierać starsze wiadomości tuż przed
dotarciem do początku wczytanej historii. Po każdej stronie ponownie sprawdza,
czy widać tę krawędź listy. Jeśli tak, po 180 ms pobiera kolejną stronę.
Wystarczy jeden gest, nawet gdy kilka stron należy do jednej zwiniętej tury.
Krótka lista, której nie da się przewinąć, uzupełnia się sama.

Odczyty zaczynają się po odtworzeniu pozycji czytania, gdy rozmowa jest
widoczna, aplikacja aktywna, a połączenie na żywo działa. Po powrocie do
nowszych wiadomości lub zasłonięciu rozmowy telefon nie zaczyna kolejnego odczytu.
Błąd lub brak postępu obu kursorów zatrzymuje doczytywanie. Kolejny gest
w stronę starszych wiadomości lub **Retry** pozwala ponowić próbę.
W trakcie odczytu telefon wstrzymuje synchronizację innych rozmów.
`maintainVisibleContentPosition` utrzymuje widoczny element przy dopisaniu historii.
Pozycja czytania jest lokalna dla telefonu i parowania: istniejący magazyn
`DeviceViewPreferences` zachowuje LRU 100 wątków, z podążaniem za końcem albo
kluczem wiadomości, jej tury i offsetem wewnątrz wiadomości. Pomiar wiadomości
jest niezależny od wysokości pracy nad nią. Powrót i restart odtwarzają wyłącznie
kotwice w załadowanym oknie; fold i grupa zawierające kotwicę otwierają się przed
pozycjonowaniem. Brak wiadomości oznacza koniec,
bez dodatkowych odczytów. Lista pozostaje przezroczysta do ustawienia pozycji.
Próby odnalezienia niezmierzonej komórki są ograniczone; odtworzenie nie animuje
przewijania i pokazuje zwinięty kompozytor z „Jump to latest” przy czytaniu historii.
Nowe wiadomości w tle nie odciągają od zapamiętanej historii, a czytelnik
podążający za końcem wraca do najnowszej wiadomości. Zapis przy końcu gestu,
zmianie widocznych tur, wyjściu z ekranu i przejściu w tło zostaje na urządzeniu.

Widoczny koniec rozmowy oznacza jej wynik jako przeczytany przez `MarkThreadSeen`
po sekundzie, dopiero po ustawieniu pozycji listy i potwierdzeniu live.
Znacznik obejmuje najwyżej `lastSeq` załadowanej osi czasu. Czytanie historii,
karta pliku lub modułu, zakryty ekran i aplikacja w tle anulują oczekiwanie.
Zmiana trafia przez overview również do pozostałych urządzeń. Ręczne
„Mark as unread” w otwartym wątku pozostaje zachowane jak w web.

Wyszukiwanie obejmuje wejścia i odpowiedzi agenta; wpisane zapytanie doczytuje
strony do początku historii. Zwykłe otwarcie ani restart nie uruchamia tego odczytu.
Cache zachowuje całe dotąd załadowane okno z granicą strony i kursorem.
Gdy checkpoint strony obejmuje zmiany już odebrane na żywo, klient zachowuje
strumień i jego kursor. Gdy strumień wyprzedził odczytaną stronę, wznawia się od
checkpointu strony, żeby odtworzyć równoległe edycje i usunięcia w rozszerzonym oknie.
Przy starszym protokole wznawia się od kursora sprzed odczytu. Karty zgód pozostają nieaktywne do
potwierdzenia live. Wyjście z ekranu anuluje odczyt.
Starszy gateway ignoruje pola stronicowania i zwraca całość.
Stan połączenia wygląda jak w web: stopka listy pokazuje kropkę i „Connected”, „Reconnecting…”
albo „Gateway unavailable” (stream bez odpowiedzi dłużej niż 12 s, jak `live-source.ts` w web);
tapnięcie otwiera arkusz ze zdaniem o stanie, kodem ostatniego błędu i małym „Reconnect now”.
Pod nagłówkiem ekranu (lista, wątek, czat bota, Settings) pojawia się wąski baner: ostrzeżenie
„The gateway is not responding…” albo „You’re offline…”, a w wątku i czacie bota informacja
„Reconnecting to live updates…”, gdy gateway odpowiada, ale stream tego ekranu się zerwał.
Po utracie połączenia backoff z jitterem rośnie od około 1 do 30 sekund;
powrót z tła lub odzyskanie sieci używa tego samego kursora. Cichy napis `Syncing…`
zajmuje stałe miejsce przy końcu timeline. Wysyłka i stop czekają na stan live;
pozostałe operacje, w tym odpowiedzi na zgody i edycja kolejki, nadal trafiają do
autorytatywnego gatewaya. Brak kopii oznacza skeleton timeline; nagłówek, model i
worker korzystają z overview/listy zamiast tymczasowych nazw.

Otwarcie z listy (także wątku bocznego lub archiwalnego) od razu rozpoczyna
push/replace. Gdy historia jest w pamięci, pierwszy render pokazuje ją razem
z czasami tur. W pozostałych przypadkach ekran korzysta z nagłówka z overview
podczas odczytu lokalnej kopii. Po odczycie otwiera `WatchThread` od zapisanego
kursora lub pobiera początkową stronę historii.
Katalogi modeli są przechowywane w pamięci przez czas życia klienta parowania
i pobierane już przy widocznej liście workerów; kompozytor odczytuje je synchronicznie.
Model, effort i uprawnienia następnej tury odtwarza `Thread.last_user_turn_choices`
według wspólnej z web funkcji `client-state/composer-choices`. Jawny wybór w szkicu ma
pierwszeństwo i idzie z wiadomością, bez zmiany domyślnych wątku. Po ponownym
otwarciu aplikacji gateway odtwarza ostatni wysłany wybór, również na innym urządzeniu
i przez połączony komputer; szczegóły: [ui-api.md](ui-api.md#wybory-następnej-tury).
Dotknięcie propozycji pod odpowiedzią agenta używa tych samych ustawień, także po
wyborze innego profilu. Tekst, załączniki i cytaty szkicu pozostają w kompozytorze.
Pigułki modelu, effort i uprawnień dopasowują szerokość do etykiet. Nieznany katalog pokazuje
kompaktowe skeletony modelu i effort (128/72 dp) zamiast surowego identyfikatora modelu;
model bez effort nie rezerwuje pustego miejsca. Toolbar jest wyrównany do prawej, więc
po zimnym odczycie katalogu grupa rośnie w lewo, a przyciski wysyłania pozostają w miejscu.
Stopka zakończonej tury zachowuje wysokość linii,
nawet gdy czasy nie są jeszcze dostępne, tak jak `TurnDetails` w web.

Androidowy build deweloperski wyłącza `expo-build-properties.android.networkInspector`.
Inspektor Expo podgląda do 1 MiB odpowiedzi HTTP/2 przed przekazaniem jej aplikacji;
dla cichego, otwartego strumienia Connect oznacza to blokadę małych delt i overview.
Nie zmienia to transportu, pinowania TLS ani autoryzacji; wyłącza tylko podgląd sieci
w narzędziach deweloperskich.

Cache zawiera wyłącznie `ThreadSnapshot`: metadane `ThreadSecret`, nigdy wartości
sekretów, ciphertext, token urządzenia ani ustawienia providera. Zwykły tekst historii
pozostaje prywatnymi danymi rozmowy. Katalog jest izolowany przez id urządzenia i pin
certyfikatu. Unpair i wykryte `Unauthenticated` po revocation zamykają cache i usuwają
pamięć oraz pliki; fence i serializacja uniemożliwiają przywrócenie ich przez spóźniony
zapis. Bez sieci urządzenie nie może wykryć zdalnego cofnięcia dostępu. Zapis łączy
zmiany w okna 2 s (także przy ciągłym streamingu) i jest wykonywany też przy wyjściu
z ekranu lub przejściu w tło.
Nie ma kolejki wysyłania offline.

Rozmowy botów i wymiany „Message from…” / „N messages with…” mają osobny wspólny
LRU: 16 widoków / 32 MiB na dysku, najwyżej 8 MiB na wpis, oraz 6 widoków / 16 MiB
w pamięci. Używają tego samego adaptera atomowych plików w prywatnym
`Paths.cache/bot-snapshots-v1`, izolowanego przez urządzenie i pin certyfikatu.
System może usunąć te pliki. Nie wymagają nowych modułów natywnych. Cache zapisuje
wyłącznie publiczne `BotConversation` i `ReadBotExchangeResponse`, nigdy tokeny,
poświadczenia connectorów, konfigurację providera ani checkpoint modelu. Zwykła treść
rozmowy pozostaje prywatnymi danymi użytkownika.

Przed połączeniem widoczna jest kopia z pamięci lub dysku i ciche „Syncing…”.
Brak kopii daje współdzielony `ConversationSkeleton`; nazwa i awatar pochodzą z listy
botów lub zapisanej projekcji. `WatchBotConversation` oraz `ReadBotExchange` wysyłają
ostatni atomowy kursor. Wymiany odświeżają przyrost co 5 s na aktywnym ekranie;
rozmowa używa strumienia. Kursor obejmuje również edycje i stan kart, nie tylko `seq`.
W rozmowie widocznej na pierwszym planie aplikacja przez `MarkBotRead` potwierdza
odczyt do najnowszej widocznej wiadomości bota z aktywnego strumienia, również
w archiwum. Współdzielona lista Bots przyjmuje potwierdzony licznik z gatewaya
i zachowuje go po powrocie z rozmowy. Starszy odczyt listy z połączonego komputera
nie cofa potwierdzenia. Przy zerze licznik znika.
Wysyłka, stop i wszystkie odpowiedzi na zgody (także „Always allow…”) czekają na live.
Granica mutacji ponownie sprawdza, czy karta jest nadal pending w potwierdzonym stanie.
Unpair i revocation jednocześnie zamykają oba cache przed usunięciem poświadczeń;
spóźnione zapisy nie mogą ich odtworzyć. Lista usuwa kopie botów zarchiwizowanych,
usuniętych lub przeniesionych oraz wymiany, w których te boty uczestniczyły.

W trakcie odpowiedzi można wysłać kolejną wiadomość przez `SendBotMessage`.
Gateway przekazuje kwalifikujący się tekst jako wskazówkę do aktywnej tury w tym czacie,
a pozostałe wiadomości, w tym wiadomości z załącznikami, cytatami lub wzmiankami,
dopisuje do kolejki. **Stop reply** pozostaje dostępny obok wysyłania także podczas
pisania lub wysyłki szkicu. Pole i przycisk wysyłania zachowują położenie po zakończeniu odpowiedzi.
Wysłanie po timeout używa tego samego client_request_id do czasu zmiany treści/trybu,
więc ręczny retry nie dubluje tury.

`packages/ui` współdzieli z web geometrię ikon Tabler outline i osobne logotypy providerów, kształty i kolory mascotów,
nazwy/kolejność Settings i akcentów. `tokens.ts` opisuje skalę typografii, spacing, radii
i statusy według `apps/web/src/app.css` oraz `shared/ui/status.ts`. Paleta RN jest generowana
z dokładnie tej samej wersji Tailwind co web: `bun --cwd packages/ui gen`. Konwersja
OKLCH → sRGB jest konieczna dla natywnego parsera kolorów; `gen:check` wykrywa rozjazd palety
i wersji Tailwind. CSS web nadal używa Tailwind; zmiany jego skali typografii/radii
trzeba przenosić do wspólnych tokenów świadomie.

Kit `src/ui` odpowiada `apps/web/src/lib/shared/ui`. Zawiera `Button` (primary, secondary, ghost, danger),
`IconButton`, `Alert` (info, warning, danger, error i wariant banner), `Notice` (wyciszony tekst, błąd jako `Alert`),
`EmptyState`, `Switch`, `Checkbox`, `SearchField`, `Segmented`, `Field`, `Sheet` i wspólne okno
potwierdzenia `confirm()` w miejsce natywnego `Alert.alert`.
Przycisk `md` ma minimum 40 dp wysokości, a w Settings 44 dp. Na ekranach ustawień akcje
domyślnie korzystają z wariantu `sm` (minimum 32 dp wysokości, domyślnie tekst 14 dp).
W stopkach zwykłych arkuszy przyciski domyślnie mają rozmiar `md`. Kompaktowa akcja ma
w ustawieniach pole dotyku co najmniej 48 × 48 dp. Przełączniki ustawień, również na listach
workerów i instancji dostawców, mają tor 32 × 18 dp wewnątrz tego samego pola dotyku.
Osobna akcja resetu zajmuje miejsce po lewej stronie przełącznika.

Typography przechowuje na urządzeniu osobny wybór fontu interfejsu i kodu. Presety
pozostają na początku wyszukiwanego pickera; nazwy mają podgląd we własnym kroju.
Lista JS obejmuje wbudowane rodziny platformy: iOS System/SF, New York (`ui-serif`),
Georgia, Avenir Next, Helvetica Neue, Times New Roman, Menlo i Courier; Android
Roboto i jego odmiany, Noto Serif (`serif`) oraz `monospace`. Picker kodu ogranicza
listę do rodzin monospace. Dowolne fonty doinstalowane przez użytkownika nie są
dostępne: ich enumeracja wymaga natywnych API, których ta zmiana JS nie dodaje.
Nie zmienia konfiguracji natywnej ani zależności; fingerprint EAS pozostaje granicą
zgodności aktualizacji. Brak rodziny używa domyślnego fontu platformy.

RN używa StyleSheet i Inter 400/500/600 (pakiet fontu, bez pobierania z sieci), SVG
z tych samych ścieżek i FlatList. Aplikacja działa edge-to-edge. Klawiaturę obsługuje
`react-native-keyboard-controller` **1.22.7** (wersja dobrana przez `bunx expo install`):
`KeyboardProvider` w root przekazuje natywne klatki do Reanimated, także przy interaktywnym
zamykaniu. Moduł wymaga nowego development buildu; sam bundle JS/OTA nie wystarczy.
`KeyboardWindow` zbiera `onMove`, `onInteractive` i `onEnd` z `useKeyboardHandler` do wspólnych
wartości `useKeyboardFrame`. Nie bierze pozycji z `onStart`, bo na iOS jest to cel animacji.
`FloatingComposer` przesuwa nakładkę na wątku UI według tych klatek, bez własnej krzywej ani
czasu animacji. Feed zachowuje pełny viewport. Na Androidzie w wątkach oraz na iOS
podczas przygotowania i przy otwarciu nowego wątku z pierwszą wiadomością odwrócona
`TimelineList` rezerwuje miejsce w wierszu pod najnowszą wiadomością. Wysokość wiersza
uwzględnia bieżącą klatkę klawiatury i zmierzoną wysokość całej nakładki kompozytora.
Lista zachowuje ten sposób rezerwacji miejsca aż do zamknięcia widoku, również gdy
zaczyna się druga tura. Dzięki temu koniec listy ma cały czas offset zero.
Podczas czytania historii natywna kotwica utrzymuje wiadomość na ekranie.
W czacie bota na Androidzie `KeyboardChatScrollView` podnosi treść także podczas czytania starszych wiadomości.
Na iOS w pozostałych wątkach i w czacie bota `IOSChatScrollView` aktualizuje inset
i offset w tej samej klatce. Jeśli lista śledzi najnowszą wiadomość, utrzymuje ją
nad polem również wtedy, gdy pole i klawiatura
jednocześnie zmieniają wysokość. Niezmieniony inset nie zapisuje `contentOffset` przy
przerenderowaniach Reacta (np. zmianie `atBottom` blisko końca), więc nie cofa trwającego
rozpędu ani nie ucina sprężystego odbicia UIKit. Przy czytaniu historii wzrost insetu
aktualizuje tylko `contentInset`, a zmniejszenie insetu ogranicza offset wyłącznie wtedy,
gdy bieżąca pozycja znalazłaby się poniżej nowego minimum.
Podczas interaktywnego chowania klawiatury przewijaniem steruje UIKit.
Inset safe area jest oddzielony od pomiaru kompozytora; pod klawiaturą zastępuje go IME.
`useFollowingList` normalizuje ujemny offset insetu iOS; kotwica foldu i „Show latest”
uwzględniają go także przy otwartej klawiaturze. Na iOS listy wiadomości używają
`keyboardDismissMode="interactive"`. Kompozytor i lista liczą dolny odstęp jako większą
z dwóch wartości: wysokość widocznej klawiatury lub dolny inset safe area. Wysokość pola
wchodzi osobno do układu rozmowy. Na Androidzie `ChatKeyboard` przekazuje ją do
natywnego `KeyboardGestureArea`.
Zmiany klawiatury nie liczą się jako gest zwijający kompozytor. Formularze Pair i Settings korzystają z `KeyboardViewport`, którego padding także śledzi klatki na UI, natomiast New thread dzieli z rozmowami `FloatingComposer` i `ChatKeyboard`.
Pełne arkusze mają własny provider w natywnym oknie. Menu korzystają z providera bieżącego okna. Settings → Appearance
przechowuje schemat kolorów (System, Light, Dark), osobne palety Light i Dark oraz
szerokość wątku w pliku `device-appearance.json` w katalogu dokumentów aplikacji.
Wybory obowiązują w tej instalacji po restarcie, aktualizacji i zmianie parowania.
Przy braku lokalnego zapisu aplikacja jednorazowo kopiuje dawne wartości konta, gdy
odczyta je z gatewaya. Starszy akcent uzupełnia brakujące palety. Jeśli użytkownik
wcześniej zmieni wygląd lub przywróci domyślne wartości, zapis lokalny ma pierwszeństwo.
Zmiany i **Restore device defaults** działają offline. Aplikacja pokazuje błąd odczytu
lub zapisu z akcją ponowienia.
Settings korzysta ze wspólnych tokenów motywów Birch, Fern, Lagoon, Cedar, Heather,
Blossom i Ash. Typografia, kontrast, ustawienia diffów i format czasu nadal są
zapisywane lokalnie w SecureStore.
Rozwinięcie archiwum wątków i botów oraz szerokość i zwinięcie sidebara również należą do urządzenia
(`DevicePreferences`, wspólny `@canopy/client-state/device-view`). Filtr projektów,
grupowanie i kolejność grup także należą do tego telefonu. Stan widoku jest zapisany
w `canopy.client-view.v2.<scope>.json` w katalogu dokumentów, osobno dla certyfikatu
gatewaya i identyfikatora parowania. Stary `canopy.settings.view.v1` w SecureStore
jest tylko źródłem migracji geometrii. Wartości przetrwają odmontowanie
listy i restart aplikacji. Otwarcie archiwalnego wątku rozwija tylko lokalne archiwum;
nie zmienia stanu desktopu ani webu. Brakujące wartości są jednorazowo inicjalizowane
ze starych pól konta, bez ich aktualizowania. Przypięcia nadal są ustawieniem konta;
pełna klasyfikacja jest w [settings-map.md](settings-map.md).
Na wąskim oknie sidebar jest natywnym ekranem listy (stos lista → wątek); web na telefonie
otwiera go jako drawer. Od 600 dp szerokości okna (klasa large screen Androida: tablety,
rozłożony foldable, telefon w poziomie) lista zostaje obok otwartego wątku lub czatu, jak
w desktopowym web. Zaznacza otwarty wątek i chowa się przyciskiem listy w nagłówku.
Domyślna szerokość to 260–320 dp zależnie od okna. Podczas przeciągania uchwytu
pionowa linia podąża za palcem, a tekst w obu kolumnach zachowuje układ.
Puszczenie uchwytu ustawia nową szerokość i zapisuje ją dla tego parowania.
Anulowanie gestu cofa linię do krawędzi panelu. Dwukrotne stuknięcie przywraca
domyślną szerokość. Uchwyt udostępnia czytnikom ekranu akcje zmniejszania,
zwiększania i przywracania domyślnej szerokości sidebara. Minimum to 260 dp, a górny limit
wynosi 45% użytecznej szerokości okna, co najmniej 260 dp i najwyżej 560 dp.
Przejściowy limit w mniejszym oknie zachowuje zapisaną preferencję na większe okno.
Składanie, obrót i zmiana rozmiaru okna przełączają układ od razu po przekroczeniu
progu. Ręczne zwinięcie i rozwinięcie przesuwają wspólną krawędź sidebara i rozmowy
w tym samym tempie. Rozmowa odzyskuje pełną szerokość na początku zwijania,
a zwęża się na końcu rozwijania. Przy ograniczeniu ruchu obie kolumny przechodzą
od razu do docelowego układu.
`ui/ScreenFrame.tsx` stosuje insets do kontrolek. Po schowaniu nazwy Canopy pasek stanu i przypięte kontrolki mają jednolite tło
sidebara. Na telefonie i w bocznej kolumnie tabletu przewinięcie listy chowa nazwę Canopy.
Przełącznik Threads/Bots, wyszukiwarka z przyciskami (w tym Create bot w Bots) i widoczny
baner połączenia pozostają nad przewijanymi wierszami. Zmiana modułu zachowuje położenie
przełącznika, a powrót na początek listy odsłania nazwę. Lista Threads kończy się
nad stopką. W Bots dolny padding pozwala odsłonić ostatni wiersz nad nakładaną stopką.
Ikony paska stanu zmieniają jasność wraz z motywem: oprócz `<StatusBar>` (aktywnego również w trakcie ekranu ładowania) wszystkie stosy nawigacji przekazują jawny `statusBarStyle`, a na iOS zapisany wybór schematu kolorów (System, Light, Dark) synchronizuje natywny styl okna przez `Appearance.setColorScheme`.
`ScreenScroll` stosuje padding treści w Pair, Settings i arkuszach szczegółów.
Timeline wątku i bota ma odwrócone końce: górny inset jest na najstarszym końcu,
a dolny rezerwuje rzeczywistą wysokość kompozytora wątku lub bota
i oddzielny inset safe area. Tło kompozytora sięga pod
home indicator; pod klawiaturą inset zastępuje jej rzeczywisty overlap.
W podziale na kolumny każda kolumna dostaje inset swojej zewnętrznej krawędzi.
Inset sidebara powiększa jego szerokość i pozostaje marginesem po zwinięciu.
W układzie od prawej do lewej sidebar wysuwa się z prawej krawędzi, a uchwyt
przesunięty w lewo zwiększa jego szerokość.
Settings stosuje tę samą regułę do własnych kolumn:
nawigacja ma 256 dp użytecznej szerokości, a długie etykiety przy większym rozmiarze tekstu
kończą się wielokropkiem. W obu układach brak wyboru otwiera General. Nagłówek
wąskiego okna otwiera wyszukiwalny wybór sekcji, a prawy inset chroni przycisk zamknięcia.
Pełne arkusze mierzą safe area we własnym `SafeAreaProvider`. Menu uwzględniają
insety bieżącego okna i wysokość klawiatury także w poziomie. Expo nie udostępnia
`FoldingFeature`; zawias Galaxy Z Fold po rozłożeniu nie zasłania ekranu, więc nie omijamy go.
Urządzenie z zasłaniającym zawiasem wymagałoby modułu natywnego (Jetpack WindowManager). Panele
szczegółów pozostają arkuszami.

`PickerSheet` w `src/ui/Picker.tsx` wyświetla listę z nagłówkami sekcji,
wyszukiwaniem przy długich listach i znacznikiem wyboru. Przy znanym przycisku
otwierającym używa `PickerPopover` w lokalnym `AnchoredOverlayHost`. W przeciwnym
razie może wyświetlić arkusz lub kartę na szerokim ekranie. Popover rozwija się
z przycisku i wraca do niego po zamknięciu. `AnchoredMorphSurface` zmienia położenie,
rozmiar i zaokrąglenie na wątku UI. Przy ograniczeniu ruchu pomija zmianę kształtu.
W oknach węższych niż 600 dp menu, podpowiedzi i lista zadań w tle mają po 8 dp
odstępu od lewej i prawej krawędzi bezpiecznego obszaru. W szerszych oknach
położenie menu zależy od przycisku, a szerokość ogranicza też bieżąca kolumna.
Panel **Drafts** zachowuje szerokość kompozytora.
Wysokość panelu wyboru zależy od treści i dostępnego miejsca. Wynosi do 560 dp.
W trybie listy wirtualizowanej zajmuje dostępną wysokość do tego limitu,
a lista sama obsługuje przewijanie bez otaczającego `ScrollView`.
Długa lista i rozbudowana stopka przewijają się niezależnie.

Każde otwarte menu ma własny host dla kolejnego wyboru. Dotknięcie poza listą,
przycisk zamknięcia, gest dostępności lub Android Back przekazany aplikacji zamykają
najwyższy panel. Formularz lub podgląd pełnoekranowy pod nim pozostaje otwarty.
Teksty nakładek korzystają ze skali `contextType` z `packages/ui` (docs/ui-scale.md),
a animacje z tokenów `motion`. Przy ograniczeniu ruchu arkusze zmieniają położenie
natychmiast (sekcja „Ruch”). Włączenie Full access wymaga potwierdzenia.

Oś czasu wątku i czat bota używają odwróconych list. Otwierają się na ostatniej wiadomości,
podążają za nowymi na dole i trzymają pozycję podczas czytania historii. Nazwy komponentów odpowiadają web, m.in. SidebarThread,
ThreadHeader, MessageComposer/ComposerBox, ThreadPanel, AppearanceSettings,
BotAvatar, ChatBubble i BotDetailsPanel. Brand assety pochodzą z `apps/web/static`.

Kompozytor wątku (także bocznego) i czatu bota jest nakładką nad feedem, z powierzchnią,
obramowaniem i cieniem w jasnym motywie oraz krótkim wygaszeniem tła.
`features/composer/FloatingComposer.tsx` ma osobny pas gradientu od **16 dp** w kompakcie do **32 dp** po rozwinięciu
nad górną krawędzią pola; gradient nie rozciąga się na pełną wysokość kontenera.
`ComposerCoverage` mierzy cały widoczny stos na wątku UI: pole, toolbar, dolny wiersz,
zawinięte cytaty, załączniki, podsumowania w kompakcie, zasobnik i statusy. Na iOS
pomiar powiększa natywny inset listy, a na Androidzie wysokość wiersza pod ostatnią
wiadomością. Obie platformy uwzględniają dolny bezpieczny margines tylko raz.
Przy końcu iOS zatwierdza inset i offset razem. Zmiana wysokości treści, postępu
zwijania lub limitu dostępnej wysokości zleca najwyżej jeden pomiar na następną
klatkę. Pomiar zatrzymuje się w spoczynku i po opuszczeniu ekranu.
Nagłe zmiany naturalnej wysokości (np. dodanie cytatów) animuje zewnętrzny klip na
wątku UI; fold zachowuje własną krzywą. Sugestie pozostają poza klipem i pomiarem.
Na Androidzie oddzielny pomiar pola służy gestom `ChatKeyboard`. Pierwszy szacunek rozwiniętego wątku to 186 dp:
pole 64, toolbar 56, dolny wiersz 36, odstęp 8, padding 20 i obramowanie 2.
W prywatnym czacie iOS rezerwuje zmierzoną wysokość pola w natywnym insecie listy. Android
rezerwuje ją w wierszu listy. Wiersz kontrolek najpierw odzyskuje
pełną wysokość, potem się rozjaśnia; przy zamykaniu znika przed zwężeniem klipu.
Decyzja o foldzie wymaga gestu czytelnika: próg końca to 8 dp, zwinięcia 192 dp i 96 dp
przebytej drogi w stronę starszych wiadomości. Każda zmiana foldu zużywa gest. Kolejny wymaga
nowego dotknięcia listy; samo zdarzenie momentum go nie tworzy. Zmiana wymiarów listy, insetu
klawiatury lub programowa korekta kotwicy unieważnia trwający gest. „Show latest” otwiera
kompozytor jawnie, bez rozpoznawania programowego scrolla jako gestu.
Na iOS i Androidzie `useFollowingList` koryguje przesunięcia natywnej kotwicy po
nadejściu nowych wiadomości, gdy czytelnik śledzi koniec. W listach z wierszem
pod wiadomościami celem jest zero. W `IOSChatScrollView` celem jest ujemny
offset uwzględniający kompozytor, safe area i klawiaturę. Korekta nie
przerywa gestów ani rozpędu czytelnika, animowanego powrotu na koniec, odtwarzania
historii ani kotwiczenia rozwijanej sekcji.
Na czas synchronicznego `scrollTo` blokuje ponowną korektę: UIKit może ograniczyć
offset do bieżącego insetu i od razu wywołać kolejne `onScroll`. Zagnieżdżone zdarzenie
zapisuje rzeczywistą pozycję, ale nie wysyła następnego polecenia ani nie wyłącza
podążania za końcem. Blokada jest zwalniana również przy wyjątku.
Lista podpowiedzi jest osobną
nakładką poza mierzonym kompozytorem: otwieranie, filtrowanie, doczytywanie i zamykanie
nie zmieniają rezerwy ani pozycji feedu. Nakładka mieści się między nagłówkiem a kompozytorem,
nad klawiaturą, z uwzględnieniem safe area; ma maksymalnie 240 dp i własne przewijanie bez
chowania klawiatury. Wejście i wyjście używają `pop`, przy ograniczeniu ruchu są natychmiastowe. Kotwica listy
pomija ten nagłówek. „Show latest” wątku jest wyśrodkowany nad zmierzonym stosem,
8 dp ponad fade, poza klipem i rezerwą osi. Pozostaje widoczny także przy rozwiniętym
kompozytorze; wejście i wyjście używają `pop` z obsługą ograniczenia ruchu.
Podświetlenie po naciśnięciu zachowuje okrągły kształt przycisku.

W wątku puste pole bez fokusu ma 44 dp wysokości. Fokus rozwija je wraz z paskiem pisania.
Po utracie fokusu lub schowaniu klawiatury pole pozostaje rozwinięte, jeśli szkic zawiera
tekst, wzmiankę, cytat lub załącznik. Puste pole wraca do jednego wiersza, a lista odzyskuje
zwolnione miejsce. Wysyłka szkicu zdejmuje fokus przed zablokowaniem pola. Po potwierdzeniu
dostarczenia szkic jest czyszczony i pole się zwija. W razie błędu zachowany szkic pozostaje
rozwinięty. Kolejka, subagenci, cel, prośby o odpowiedź i wiersze statusu pozostają
widoczne również nad zwiniętym polem. Przewijanie wątku nie zmienia rozmiaru pola.

Czat bota zachowuje zwijanie podczas czytania historii według reguł webowego `ComposerCompaction`:
co najmniej 192 dp od końca i 96 dp ruchu ku starszym wiadomościom, rozwinięcie blisko końca
lub po tapnięciu, fokusie albo pisaniu. Pozycja przewijania żyje we wspólnej wartości
(`useFollowingList`), więc listy rozmów to listy Reanimated (`TimelineList`, `Animated.FlatList`).
Wszystkie części kompozytora
czytają jedną wartość postępu (`ComposerMotionContext`): `ComposerFold` animuje własną
przyciętą wysokość i przezroczystość, a pole tekstowe i przycisk wysyłania swoje rozmiary
i położenie (tokeny `motion.slow` / `motion.medium`, `smoothOut`); ograniczenie ruchu
przełącza od razu. W wątku natywny `TextInput` wypełnia dostępną przestrzeń.
Wysokość pola wynika z układu tekstu, łącznie z automatycznym zawijaniem.
Kompozytor nie ustawia wysokości na podstawie
`onContentSizeChange`, więc kolejne otwarcia klawiatury nie dodają ponownie
tego samego miejsca. Skrócenie szkicu zmniejsza pole również po ponownym ustawieniu fokusu.
W prywatnym czacie lista oddaje miejsce po usunięciu wierszy już podczas pisania.
Na Androidzie `keyboardDidHide` kończy pisanie także po pominiętym zdarzeniu strumienia
klatek klawiatury. Androidowe pole tekstowe nie przyjmuje animowanych rozmiarów, więc
animuje się ramka wokół niego.

Na iOS pole tekstowe przejmuje obsługę dotyku przy zmianie zaznaczenia tylko wtedy,
gdy palec dotyka ekranu. Dzięki temu po wpisaniu znaku pierwsze tapnięcie dociera do
wybranego przycisku, a przeciąganie uchwytów zaznaczenia nadal należy do pola.
Poprawka dla React Native 0.88.1 dotyczy wszystkich pól tekstowych
([zgłoszenie w React Native](https://github.com/react/react-native/issues/58445)).

Podczas pisania w rozwiniętym kompozytorze widać pasek z załącznikami, modelem
i wysyłaniem oraz wiersz z **Review access**. W otwartym wątku długi szkic
przewija się w polu nad przyciskami. Android po zamknięciu klawiatury zostawia
fokus w polu, więc kompozytor sam go wtedy zdejmuje.

Menu w tym samym oknie pozostawia fokus w polu szkicu. Dopiero dotknięcie
wyszukiwarki przenosi go do menu. Przy zamykaniu menu poprzednie pole przejmuje
fokus, o ile nadal istnieje i użytkownik nie schował klawiatury. Lista obsługuje
dotknięcia przy otwartej klawiaturze. Osobne okno `Overlay` czeka na
`KeyboardController.dismiss()` przed prezentacją.
Scrim pokrywa pełne okno niezależnie od insetów klawiatury; dolny sheet nie skaluje się
od krawędzi ekranu, więc nie odsłania bocznych ani dolnych szwów. Menu załączników
nadal sprawdza typ schowka bez odczytu obrazu;
„Paste image” czyta obraz dopiero po wybraniu tej akcji. Szkic i wybory pozostają zachowane.
Bot zachowuje jednorzędową pigułkę z rosnącym polem tekstowym. New thread używa dolnego `FloatingComposer`, który zawsze trzyma rozwinięte pole z jednorzędowym paskiem narzędzi i zachowuje widoczny wybór workera. Formularz tworzenia wątku bocznego przewija arkusz.

`Overlay` i pełny `SheetSurface` korzystają z tego samego przezroczystego okna Modal oraz
`useOverlayTransition`: powierzchnia wjeżdża spod dolnej krawędzi i wyjeżdża samą translacją,
bez zmiany opacity ani skali, także w kartach od 600 dp. `sheetSpring` w `ui/motion.ts`
(masa 1, sztywność 300, tłumienie 34, bez przestrzelenia) daje prawie krytyczne tłumienie
i odczucie około 400–500 ms. Tylko scrim zmienia opacity według postępu położenia.
Uchwyt i nagłówki oznaczone `SheetDragArea` obsługują `PanResponder`; zdarzenia dotyku
przychodzą przez JS, a obliczenia, wartości i style Reanimated oraz sprężyna biegną na UI,
bez renderów React podczas ruchu. Nie gwarantuje to dostarczania dotyku przy zablokowanym JS.
Strefa uchwytu ma 44 dp wysokości i pełną szerokość arkusza. Zwykły dotyk uchwytu lub
nagłówka zgłasza responder w fazie bubbling: zagnieżdżone przyciski zachowują tapnięcia.
Ruch zaczyna przeciąganie dopiero po przekroczeniu 6 dp w pionie i przewadze nad ruchem
poziomym; capture może wtedy przejąć gest rozpoczęty na przycisku nagłówka. Samo
tapnięcie chrome nie porusza arkuszem ani nie zamyka klawiatury.
Gest w dół przesuwa arkusz 1:1. Puszczenie po 28% jego zmierzonej wysokości lub po
co najmniej 8 dp z prędkością ≥ 900 dp/s zamyka go z prędkością gestu; ruch w górę
ma malejący opór ograniczony do 15% wysokości. Odwrócenie prędkości poniżej −300 dp/s
anuluje zamknięcie. Anulowany lub krótki gest wraca do położenia spoczynkowego.
Pierwszy gest z otwartą klawiaturą zamyka wyłącznie klawiaturę; następny przesuwa arkusz.
Przewijana treść zachowuje natywne przewijanie: PanResponder nie zapewnia niezawodnego
przejęcia aktywnego ScrollView na obu platformach bez skoku ani konfliktu responderów.
Zamykanie przez uchwyt (akcja dostępności „Close”), escape, przycisk, tło i Android back
korzysta z tego samego wyjścia. Ustawienie reduced motion usuwa sprężyny, ale zachowuje gest.
Wspólne kontrolki zamknięcia wywołują `onClose` po animacji i usunięciu natywnego okna,
więc rodzic może wtedy odmontować cały komponent. Przy zamykaniu przez `visible=false`
`Overlay` zachowuje ostatnią treść do końca wyjścia. `onDismiss` nadal uruchamia akcje
prezentujące kolejne okno dopiero po natywnym zamknięciu.

UIKit prezentuje z jednego kontrolera tylko jeden modal: drugi, otwarty z okna aplikacji
przy otwartym arkuszu, zostaje odrzucony, a React Native i tak uznaje go za pokazany.
Dlatego `ui/overlay-stack.ts` rejestruje każdy `Overlay` z rodzicem (najbliższy `Overlay`
albo okno aplikacji). Rodzeństwo prezentuje się po kolei: następne czeka, aż poprzednie
zniknie natywnie (iOS `Modal.onDismiss`, Android commit; awaryjnie po 1 s). Rodzic
zachowuje natywny modal, dopóki zagnieżdżone nakładki są na ekranie, bo UIKit zamknąłby
tylko najwyższą i zostawił niewidoczny arkusz przechwytujący dotyk. `confirm()` pokazuje
dialog wewnątrz najwyższej otwartej nakładki (`OverlayLayer` renderuje `ConfirmHost`
w każdym `Overlay`), więc potwierdzenie z arkusza pojawia się nad nim, a arkusz zostaje
otwarty. Gdy arkusz zamyka się przed pokazaniem dialogu, dialog przechodzi niżej; gdy
zamyka się pod dialogiem, dialog jest anulowany.

Pusty kompozytor obsługujący triggery pokazuje tylko `/ commands · $ skills · @ files · # references · ! shell`.
Podpowiedź jest zawsze jednym wierszem z wielokropkiem na końcu, poza pomiarem tekstu pola;
nie zmienia treści ani wysokości podczas zwijania i rozwijania. Kompozytory bez triggerów
zachowują własny placeholder. Wszystkie pola korzystają z `ui/TextInput`: na iOS usuwa
odziedziczone `lineHeight`, aby UIKit używał metryk fontu dla tekstu i placeholdera.
Zwykłe `Text` oraz style pól na Androidzie zachowują dotychczasową interlinię.

Markdown renderujemy natywnym Text/View po tokenizacji, bez HTML/WebView i automatycznego
pobierania obrazów. Linki otwierają tylko HTTP(S) po tapnięciu. Narzędzia/praca są domyślnie
zwinięte; bardzo długi output ma jawny limit podglądu 12 tys. znaków.
Obrazy transkryptu, wyniki obrazowe narzędzi i załączniki wiadomości mają miniatury.
Odczyt przez `GetThreadBlob` / `GetAttachment` używa tego samego przypiętego klienta co wątek,
także dla połączonych komputerów. Tapnięcie otwiera pełny ekran z gestami powiększania
i przesuwania; przesunięcie w dół przy skali 1 zamyka widok. Ten sam viewer otwiera
lokalny podgląd załącznika w kompozytorze, również podczas wysyłania. iOS eksportuje
obraz arkuszem Share z usuwanej kopii tymczasowej, Android zapisuje go w katalogu
wybranym przez użytkownika. Nie dodajemy modułu galerii ani uprawnień do biblioteki zdjęć.
Odczyt obrazu ma limit 40 MiB dla załączników i 20 MiB dla blobów wątku.
SVG i inne formaty plikowe nie są renderowane.
Niezmienne obrazy trafiają do prywatnego `Paths.cache/images-v1`: klucz zawiera pełny
kwalifikowany identyfikator załącznika albo wątku i SHA256 blobu oraz wariant miniatura/pełny.
Katalog parowania i nazwy plików są haszowane; nie zapisujemy ich w bibliotece zdjęć ani logach.
LRU ogranicza pliki do 200 MiB i 2048 wpisów, a pamięciowy indeks URI do budżetu 24 MiB
ważonego rozmiarem zakodowanych obrazów. To nie jest limit natywnie zdekodowanych bitmap.
`Image` dostaje `file://`, bez utrzymywania kopii base64. Żądania tego samego klucza są wspólne;
odejście ostatniego odbiorcy anuluje RPC. Unpair, revocation i zmiana parowania zamykają
cache przed usunięciem plików. System może wyczyścić cache; brakujący plik pobieramy ponownie.
Obrazy osi czasu rozpoczynają odczyt dopiero po przecięciu okna ekranu, również wewnątrz
jednej wysokiej tury; przewijanie odświeża pomiar najwyżej co 100 ms i po zatrzymaniu.
Załączniki w listach i wysłane chipy używają miniatur, gdy gateway je udostępnia.
Dla pliku HEIC lub HEIF bez miniatury lista i pełnoekranowy podgląd korzystają
z tej samej pobranej kopii oryginału. Obraz dekoduje system. Jeśli dekoder nie
odczyta zdjęcia, użytkownik nadal może zapisać oryginał na Androidzie lub udostępnić go na iOS.
`GetThreadBlob` nie ma wariantu miniatury: dla blobów listy wykorzystują dostępny obraz źródłowy.
Załączniki tekstowe i Markdown otwierają się także z composera po wysłaniu pliku do
gatewaya. `GetAttachment.preview` pobiera do 128 KiB przez istniejące trasowanie do
domu i autoryzację właściciela. Cache podglądów jest ograniczony do 64 wpisów na klienta
sesji, a widok do 2000 wierszy, z jawnym komunikatem o obcięciu. Nieprawidłowy UTF-8
dekoduje się z zastępowaniem. Treść binarna nie trafia do czytnika tekstu. „Rendered” / „Source”
używa natywnego renderera Markdown i preferencji urządzenia; tekst można kopiować,
zawijać oraz zapisać/udostępnić w całości. Pełne bajty tekstowego załącznika są
pobierane dopiero po wybraniu **Download**.
„Show full output” / „Show full diff” otwiera pełny tekst w osobnym widoku. Podgląd inline
nadal ma 12 tys. znaków. Bloby są pobierane dopiero po otwarciu przez `GetThreadBlob`,
po autoryzacji właściciela i z routingiem do domu wątku. Gateway i viewer ograniczają
odczyt do 8 MiB; większa treść wyjaśnia limit i prosi o mniejszy fragment.
Lista wirtualizuje fragmenty do 4096 znaków, także pojedyncze bardzo długie linie.
Wynik, diff i bloki kodu mają akcję kopiowania.
Pełny diff korzysta z tych samych preferencji układu, kolorów, białych znaków i zawijania
co podgląd. Przytrzymanie wiadomości otwiera menu „Message actions” z akcją „Copy message”.
W wiadomości agenta (także w „Working for”) i w rozwiniętym rozumowaniu „Select text”
otwiera tekst widoczny w chwili przytrzymania. Można przytrzymać słowo i przeciągnąć
uchwyty przez granice akapitów lub bloków kodu. „Copy” kopiuje dokładne zaznaczenie,
a „Quote selection” wstawia je do szkicu ze źródłem. Limit 20 tys. znaków dotyczy
wybranego cytatu. W historii tylko do odczytu menu zaznaczenia udostępnia „Copy”.
Arkusz akcji wiadomości można też otworzyć czytnikiem ekranu. „Quote passage” nadal
otwiera edytor całej wypowiedzi. Wiadomości pośrednie we foldzie nie mają rzędów ikon.
Końcowa odpowiedź ma jeden rząd: „Copy answer”, „Quote passage”, „Fork from here” i czas
tury. Przytrzymanie działa też na niej. Ikony mają etykiety dostępności, kopiowanie zmienia
ikonę na check i ogłasza „Copied”, a cele dotyku mają 48 dp. Cytat ze stopki zachowuje
identyfikator ostatniej wiadomości oraz wątek źródłowy. Menu akcji zamyka się przed
otwarciem edytora cytatu. Kopiowanie pozostaje dostępne w historii tylko do odczytu,
cytowanie i fork zachowują dotychczasowe warunki dostępności. „Fork from here” używa
`CreateThread`, z identycznymi warunkami dostępności jak web, i otwiera nowy wątek.
Przytrzymanie własnej, rozpoczętej wiadomości udostępnia też „Edit from here”.
Kompaktowy arkusz potwierdza liczbę cofanych wiadomości, anulowanie kolejki i żądań
oraz zatrzymanie aktywnej pracy i zadań w tle. Gdy agent udostępnia checkpointy,
właściciel wybiera „Conversation only” albo „Conversation and files” i może rozwinąć
listę przywracanych plików. W przeciwnym razie arkusz mówi „Files stay as they are”.
Ograniczenia agentów i granic wykonania egzekwuje gateway; szczegóły w [threads.md](threads.md).
Wynik trwałej operacji wraca przez `GetThreadRewind`, także po utracie odpowiedzi.
Tekst, cytaty i powiązania załączników wracają do composera; bieżące ustawienia modelu
i uprawnień zostają zachowane. „Swap saved drafts” pozwala wrócić do wcześniejszych
niewysłanych szkiców w tej sesji ekranu. Cofnięta historia jest domyślnie zwinięta pod
„N messages rewound” z „Show”/„Hide”, „Undo” i odzyskaniem szkicu przez „Edit message”.
Undo jest dostępne przed kolejną turą lub cofnięciem; nie uruchamia pracy ponownie
i nie przywraca stanu plików. Zmiana nie dodaje modułów ani konfiguracji natywnej.
Uchwyty zaznaczenia w „Select text” obsługuje system w osobnym widoku WebView.
Treść wiadomości jest w nim wyłącznie tekstem, a kolejne aktualizacje wiadomości nie przesuwają uchwytów.
Obrazy i bloby odziedziczonych tur są odczytywane przez ich wątek źródłowy.

Plakietka załącznika otwiera wspólną przeglądarkę: obrazy jako miniatury i pełny ekran,
tekst UTF-8 do 128 KiB i 2000 wierszy (Markdown także renderowany) oraz dokumenty
z [podglądem systemowym i pobieraniem](#akcje-pliku). Otwarcie plakietki PDF lub
arkusza nie pobiera automatycznie całej zawartości załącznika.
Akcja „Quote passage” przy odpowiedzi, rozumowaniu, kodzie, wyniku i diffie otwiera
arkusz z przewijanym podglądem fragmentu i źródłem. Jawnie oznaczony Markdown
jest renderowany, a zwykły tekst i kod zachowują swój format. Komentarz opcjonalny
oraz główny przycisk „Add quote” / „Save quote” są w stałej stopce ponad klawiaturą;
podgląd oddaje im miejsce przy jej otwieraniu. Długi komentarz przewija się wewnątrz
pola. „Edit passage” otwiera natywne pole fragmentu w pozostałym obszarze arkusza;
„Use passage” wraca do podglądu, zachowując komentarz. „Jump to source” i link PR
są przy podglądzie, a usuwanie cytatu ma osobny przycisk obok zapisu.
Systemowego menu zaznaczenia tekstu
nie rozszerzamy modułem natywnym.

Nowy cytat trafia nad odpowiedź, za wcześniejsze cytaty. Każdy podgląd pokazuje
do dwóch wierszy z kolorową kreską po lewej. Lista przewija się do dodanego fragmentu.
Dotknięcie podglądu otwiera arkusz z pełną treścią, komentarzem i źródłem.
Przycisk × usuwa tylko wybrany cytat. Kursor zachowuje pozycję w odpowiedzi.
Można wysłać same cytaty bez tekstu.

W szkicu i wysyłanej wiadomości cytaty zachowują zakresy w tekście.
Pole edycji pomija początkowe znaczniki z pojedynczą spacją po każdym
i przelicza pozycję kursora oraz zaznaczenie w jednostkach UTF-16.
Dotyczy to także szkiców ze starszymi znacznikami w nawiasach.
Cytaty zapisane w środku wypowiedzi pozostają na swoich miejscach.
Limity są wspólne z gatewayem: 20 cytatów,
20 tys. znaków fragmentu i 4 tys. znaków komentarza. Długi wynik udostępnia też cytowanie
poszczególnych fragmentów listy. Wysłane cytaty pozostają w tekście w swoich miejscach;
dotknięcie pokazuje pełną treść, komentarz i „Jump to source”:
osobny odczyt strony historii po `target_item_id` odnajduje źródło także poza załadowaną osią.
Edytor, edytor kolejki i Markdown wysłanych wiadomości korzystają ze wspólnego
wyliczania zakresów UTF-16. Cytaty z zakresem nie trafiają do starszych bloków nad tekstem;
cytaty bez zakresu zachowują te bloki, a otwarcie ich w edytorze kolejki zamienia je
na tokeny przez `inlineLegacyQuotes`. Krótkie etykiety nie zawierają komentarza:
pełna notatka pozostaje w przewijanym podglądzie, tak jak w karcie webowej.
W czacie bota odczyt stron rozmowy znajduje pełną wiadomość źródłową, również poza bieżącym oknem.
Panel PR dodaje `Send to agent` do komentarzy, review, nieudanych checków/jobów
i wyświetlanych fragmentów logu. Powrót do wątku dodaje cytat nad odpowiedzią
i przywraca fokus w polu wiadomości. `Cite` w menu elementu otwiera dotychczasowy
edytor fragmentu. Natywne zaznaczanie nie wymaga nowego modułu. Podgląd w polu zawiera
znak PR, autora i krótki fragment. Podgląd pokazuje repozytorium/numer, plik/linię,
czas i URL (`Open on GitHub`). Metadane i kontekst diffu są sprawdzane w cache
właściciela na gatewayu bez żądania GitHub przy wysyłaniu. Cała zmiana pozostaje JS.
Komunikaty błędów korzystają ze wspólnego `turnNotices`: poprawnie zakończona
tura zachowuje je jako kompaktowe ostrzeżenia we własnym foldzie pracy, z licznikiem
powtórzeń i „Show details”. Trwały czas oraz sekwencje itemów naprawiają brakujące
powiązanie starszych komunikatów; błędy znanych tur spoza okna nie trafiają pod
ostatnią stopkę. Reguły są wspólne z webem ([timeline-folding.md](timeline-folding.md)).

Oś czasu nadąża za web: grupę pracy otwiera i zwija Settings → Threads → Conversation → Turn activity
(„While working”, „Tool calls”, „After the turn”, z resetem), według tej samej reguły `workFoldOpen`
z `@canopy/domain/work-fold` co web; tapnięcie decyduje dalej. Grupy narzędzi domyślnie są
zwinięte, także pojedyncza grupa. „Tool calls: Expanded” otwiera je podczas pracy niezależnie
od całej sekcji. Zwinięty nagłówek pokazuje bieżący krok i status. `WorkGroupChoices` zachowuje
ręczny wybór poza wirtualnymi komórkami, tak jak web ([timeline-folding.md](timeline-folding.md)).
W rozwiniętej aktywności wiadomości agenta mają po 8 dp dodatkowego odstępu
nad i pod tekstem, tak jak w webie. Dzięki temu łatwiej odróżnić tekst od grup narzędzi.
Ręczne wybory foldów i grup pozostają także po ponownym otwarciu wątku, w granicach
retencji widoków; nie są zapisywane na dysku. Pomiary wysokości komórek nadal należą
do instancji natywnej `FlatList` i nie przechodzą między ekranami. Preferencje dotyczą tego
telefonu i leżą w `device-preferences.json` w katalogu dokumentów aplikacji
(`src/storage/preferences.ts`), nie w ustawieniach gatewaya. Wiersze pracy mają
stopień `work` (15/13). Nagłówki grup i poszczególnych wpisów aktywności, w tym
konsultacji doradcy i rozumowania, mają tekst 13 dp i ikony 14 dp. Samodzielne
wiersze mają tło o wysokości co najmniej 40 dp, a wpisy w grupie korzystają z jej
tła. Polecenia powłoki w nagłówkach są zapisane krojem monospace 12 dp.
Tura powłoki (`Turn.shell_command`) ma kartę
z kodem wyjścia, 4 wierszami wyniku i „Show output”. Po karcie pokazuje tę samą pracę
i odpowiedź agenta co zwykła tura; odpowiedź pozostaje poza foldem, a zakończona praca
bez wierszy ma nieinteraktywny nagłówek „Worked for …”. `!` na początku kompozytora włącza tryb
powłoki (obramowanie rose, nota w miejscu kontrolek). Wiadomość przed zleceniem startu nie jest
turą na osi czasu (jak w web): pokazuje ją kolejka w zasobniku, a tura pojawia się po `dispatched`
z notą „Queued”. Pliki tury są odznakami w dymku.

Status (2026-11-28). Na iOS i Androidzie historia pokazuje zmianę modelu lub
poziomu rozumowania przy turze, która używa nowego wyboru. Zmianę dostawcy lub profilu oznaczają również nazwy instancji,
nawet gdy model pozostaje ten sam. Dotknięcie wpisu z opisem kontekstu
pokazuje sposób kontynuacji i zakres historii przekazanej nowej sesji.
Podczas kompaktowania widać „Compacting context…”. Po zakończeniu wiersz podaje
liczbę tokenów przed i po operacji, o ile dostawca przekazał pomiary.

Kompaktowanie kontekstu jest granicą segmentu, tak jak steer. Wiersz
„Context compacted” stoi między poprzednią a dalszą pracą, poza zwijanymi foldami
i grupami narzędzi. Pozostaje widoczny po zwinięciu aktywności oraz po ponownym
otwarciu wątku; podział wynika z zapisanego itemu `context_compaction`.

Steer od bota jest wiadomością od agenta, z nazwą i awatarem nadawcy obok stanu
dostarczenia. Po wejściu do tury dymek stoi poza zwijaną aktywnością. Przy
wznowieniu strumienia sekwencyjnego gateway uzupełnia nadawcę także we wcześniej
zapisanym oknie historii telefonu.

**Zasobnik nad kompozytorem** (`features/threads/tray`, web: `ComposerTop`) jest
kartą o szerokości obudowy kompozytora. Ma promień 16 dp, obramowanie 1 dp z każdej
strony i pojedyncze separatory między widocznymi wierszami. Od następnego elementu
dzieli go 8 dp na wspólnym tle. Pod zasobnikiem pojawia się zakładka **Drafts**,
gdy są dostępne szkice, albo obudowa kompozytora.
Kolejność paneli odpowiada web: cel, lista zadań, subagenci, kolejka, ostrzeżenia
o użyciu i prośby o odpowiedź. Nagłówki mają co najmniej 48 dp wysokości, ikonę
16 dp, chevron 12 dp i podstawowy poziomy odstęp 12 dp. Zasobnik pojawia się, gdy
ma co najmniej jeden panel. Historia importu, wątki zarchiwizowane i wątki
z usuniętym worktree pomijają zasobnik. W karcie widać nagłówki. Dotknięcie celu, listy zadań
([`update_tasks`](agent-bus.md#lista-zadań-update_tasks)), subagentów lub kolejki otwiera
przewijany popover zakotwiczony w odpowiednim nagłówku. Strzałka zmienia
kierunek przy otwarciu. Dotknięcie „…” lub podsumowania załączników w kolejce
otwiera kolejny panel nad listą. Otwarcie nie zmienia wysokości zasobnika ani
miejsca zarezerwowanego na rozmowę.
Nagłówki działają także przy zwiniętym kompozytorze.
Wysyłanie sygnalizuje wskaźnik w przycisku wysyłki. Przy oczekiwaniu na komputer
komunikat pojawia się w nakładce poza pomiarem kompozytora. „Queued” korzysta
z nagłówka pracy tury, który po starcie pokazuje czas pracy agenta.
Nad zasobnikiem są wiersze statusu („Syncing…”, sekrety, błąd wysyłki, komputer offline)
i chip zadań w tle.
Podczas pisania w zasobniku pozostaje nagłówek celu, o ile nie ma otwartych
podpowiedzi. Pozostałe panele i chip zadań w tle zwijają się, oddając miejsce rozmowie.
W trakcie chowania klawiatury ich wysokość i krycie zmieniają się wraz z jej
położeniem, także po odwróceniu gestu. Nie czekają na zwinięcie pustego pola.
Przy ograniczeniu ruchu widoczność zmienia się od razu po zakończeniu edycji
i schowaniu klawiatury. Samo powiadomienie o animacji przy zerowej wysokości
klawiatury nie zmienia widoczności paneli. Podczas wysyłania i w menu
**How to send** zasobnik i chip pozostają ukryte. Komunikaty
o błędach, prośby o sekrety i informacja o niedostępnym komputerze pozostają
widoczne.
Wiersze statusu, zasobnik i kompozytor leżą na wspólnym tle z jednym wygaszeniem
16–32 dp u góry. Status i zasobnik pozostają poza pomiarem pola dla gestów klawiatury.
Pomiar całego stosu obejmuje je w każdym stanie. Ostatnią wiadomość można przewinąć
ponad nakładkę, a przycisk **Show latest messages** znajduje się nad całym stosem.
Podczas śledzenia końca rozmowa dostosowuje pozycję do wysokości stosu. Podczas
czytania historii zachowuje pozycję.
Wysokość zasobnika i rezerwa osi czasu podążają za tą samą animacją. Wiersze
zasobnika i kolejki używają `rise` i `layout` przy zmianach listy.

Panel subagentów (`SubagentsPanel`, web: `SubagentsPanel`) pokazuje tylko pracujących
i czekających na odpowiedź (`subagentsOf` z `@canopy/domain/subagents`). Nagłówek liczy tylko
aktywnych („2 subagents working · 1 needs you”, ten sam `subagentSummary` co web) i pokazuje ikony
ich dostawców. Dla każdego subagenta panel pokazuje kropkę stanu, tytuł do dwóch linii,
osobną etykietę stanu i podgląd ostatniej wiadomości do dwóch linii. Dotknięcie wiersza zamyka panel,
a następnie otwiera wątek z historią i możliwością dalszej wiadomości.
Zakończeni znikają z zasobnika; pełna linia
(„N finished”, „Previous subagents”) jest w szczegółach wątku. Otwarcie jest lokalnym stanem
panelu, bez zapisu preferencji urządzenia i bez aktualizacji całego feedu. Kolejka również
zaczyna od samego nagłówka. Chip zadań nadal otwiera kotwiczoną nakładkę z akcjami i podglądem wyjścia.
Chip zadań używa `TrayChevron`, wskazującego w górę przed otwarciem, a w dół po otwarciu.
Jego nakładka używa `disclosure-motion`: wysokość, przenikanie i przesunięcie o
`distance.micro`, otwarcie na `slow`, zamknięcie na `medium`, z `smoothOut`. Ograniczenie ruchu
wyłącza te przejścia. Pytania i zgody zachowują własny arkusz.

Szczegóły wątku pokazują linię subagentów z webowym grupowaniem z `@canopy/domain/subagents`:
przy „Keep finished subagents in the list” = Off zakończeni, także archiwalni, są pod rozwijanym
„N finished”. Rozwinięcie zapisuje `finishedSubagentsExpanded` (domyślnie Off). On pozostawia
ostatnie 10 minut na głównej liście, a starszych pod „Previous subagents” z liczbą nieudanych.
Wiersz ma ucięty tytuł, stan (w tym „Waiting for an answer”), ikonę dostawcy i model oraz pierwszą
linię ostatniej wiadomości bez znaczników markdown. Zakończeni mają też względny czas aktywności.
Grupy używają `Expand`, chevron `useTween`; ograniczenie ruchu przełącza je natychmiast.
Archiwalny wątek wymaga najpierw „Unarchive”.
Odrzucona przez gateway wiadomość pokazuje jego powód zamiast ogólnej noty o ponowieniu.
Zdarzenia `turnStarted` / `turnFinished` od dostawcy lub wznowienia odtwarzają w reduktorze
mobile turę z czasem początku i końca, zanim nadejdzie jej projekcja. „Working for …” zachowuje
dzięki temu czas także dla tur rozpoczętych przez dostawcę; zapis cache zachowuje te czasy.
W wątku odpowiedź agenta, rozumowanie (także zwinięty podgląd) oraz wyniki poleceń i narzędzi
pojawiają się po zakończeniu każdej linii. Widok korzysta z tej samej reguły co web i desktop
(`@canopy/ui/streaming`): nagłówek tabeli czeka na kolejny pełny wiersz, a koniec elementu
lub tury odsłania również ostatnią linię bez znaku nowej linii. Wyjście zadania w tle
podlega tej regule do zakończenia samego zadania, również gdy przeżyje ono turę.

Wiersze osi czasu wyglądają jak w web (`src/features/timeline`): każdy rodzaj itemu ma widok jak `components/items` w web (komendy z kodem wyjścia, narzędzia z tytułem z rejestru, zmiany plików z diffem, rozumowanie, wyszukiwanie, plan/to do, obraz, kompakcja, zdarzenie dostawcy, zapis zgody lub pytania, subagent z zagnieżdżoną pracą, zadanie w tle ze Stop i ogonem wyjścia, wywołania magistrali agentów na fioletowo z kartą subagenta i dostarczenia). Wejście tury pokazuje jego pochodzenie (zadanie, wiadomość, raport od agenta z nadawcą i modelem, pytanie wątku bocznego, harmonogram, bot, notatka o zakończonych zadaniach w tle), steery mają notę, komunikaty dostawcy są wierszami, a nieudana tura pokazuje wyjaśnienie błędu ze szczegółami. Fold „Working for …” / „Worked for …” ma czas, liczniki albo bieżącą czynność, „N still running” i grupy narzędzi („Read 1 file and ran 5 commands”). Etykiety, liczniki i opisy narzędzi pochodzą ze wspólnych modułów `@canopy/domain` (`tools`, `work-summary`, `turn-origin`, `status-look`, `humanize`, `format`, `questions`, `failure-presentation`, `first-line`), tak jak w web. Czat bota używa tego samego układu co web (`@canopy/domain/bot-chat`: `botEntries`, `layoutChat`): linie dat, serie dymków z ciaśniejszymi rogami, linie wymian bot ⇄ bot, zdarzenia, błędy odpowiedzi i karty w kolejności czasu oraz wiersz statusu bota. Ręczne przełączanie foldu trzyma nagłówek w miejscu (timeline-folding.md, „Pozycja przy ręcznym przełączaniu”).
Pytania Claude `AskUserQuestion`, Codex `request_user_input` i `request_user_input_async` oraz platformy `ask_user`
obsługuje wiersz „Answer questions” / „Review request” w zasobniku, najbliżej pola, z liczbą
oczekujących i licznikiem „Expires in m:ss” pierwszej prośby; dotknięcie otwiera arkusz.
Bez próśb wiersza nie ma. Wszystkie zestawy
mają wspólne parsowanie i kodowanie odpowiedzi z web (`@canopy/domain/questions`):
jedna/wiele opcji z opisami i rekomendacją, własny tekst, Back, Skip question, Skip all
oraz Dismiss request dla pytań synchronicznych. Nagłówek pytania zawiera
**Choose one** lub **Choose any**. Rekomendacja nie zaznacza odpowiedzi.
Kompozytor odpowiedzi używa tego samego pola, wyboru plików i cytatów co wiadomość.
**Quote question** pozwala zaznaczyć część pytania lub opcji. **Quote message**
odsłania historię wątku. Przytrzymaj wiadomość, wybierz fragment i wróć z cytatem
do odpowiedzi. **Return to answer** pozwala wrócić bez wybierania tekstu.
Na małym ekranie wybór źródła jest w **Add quote**. Gdy klawiatura ogranicza
miejsce na pliki, **Show files** odsłania listę.

Strzałka zatwierdza krok lub wysyła cały zestaw. Własny tekst, cytat lub plik ma
pierwszeństwo przed opcjami. Szkice każdego kroku pozostają w widoku przy zamykaniu
arkusza, przełączaniu zestawów i pisaniu zwykłej wiadomości. Pominięcie kroku wyklucza
jego pliki i cytaty. Pytania poufne i przekazanie przeglądarki zachowują oddzielne
kontrolki. Starszy gateway bez `Interaction.answer_attachments` ukrywa dodawanie plików.
[Format odpowiedzi](ui-api.md#pytania-nad-kompozytorem)
Pytania subagentów są dostępne w rodzicu z etykietą subagenta. Pole
`Thread.has_pending_requests` w overview uwzględnia również pytania asynchroniczne
pracującego subagenta. Telefon subskrybuje jego żądania do czasu rozstrzygnięcia
ostatniej sprawy. Strumień zawiera oczekujące interakcje oraz komendy i zmiany plików
powiązane ze zgodami. Przy połączeniu ze starszym gatewayem telefon sprawdza również
pracujące wątki, dla których licznik oczekujących interakcji pomija pytania asynchroniczne.
`AnswerInteraction` idzie tym samym
przypiętym transportem i tokenem urządzenia co inne RPC. Gateway egzekwuje właściciela,
ważność i kontrakt odpowiedzi. Oś czasu pokazuje odpowiedzi, pominięcia i odrzucenie.
Ten sam arkusz obsługuje zgody: Allow, Deny oraz Allow for this session przez
`AnswerInteraction.allow_for_session`, egzekwowane przez gateway i harness.
Pokazuje pełną komendę, katalog albo proponowaną zmianę z dostępnego itemu.
Dla `thread_shell` i `ssh_shell` w wątku i kolejce decyzji można wybrać tylko
**Allow once** lub **Deny**. Karta pokazuje polecenie oraz katalog roboczy,
jeśli worker go podał. Ostrzega, że wcześniejsze polecenia mogą wpłynąć na wykonanie kolejnego.
Przy `ssh_shell` nagłówek karty i wpis w historii wskazują SSH. Karta pokazuje
konto i serwer oraz informuje, że polecenie wykracza poza lokalny sandbox.
Przy otwarciu widoczny jest port i sposób uwierzytelnienia, a przy poleceniu
także nazwa maszyny zgłoszona przez serwer. Każda zgoda dotyczy jednej
czynności i wygasa najpóźniej po dwóch minutach. Właściciel odpowiada
w aplikacji połączonej bezpośrednio z gatewayem, który prowadzi wątek.
Przekazane żądanie z połączonego komputera nie potwierdza tożsamości
właściciela. W takim przypadku gateway odrzuca odpowiedź dotyczącą SSH.
O dostęp do aplikacji w tle na macOS i sterowanie oknem administratora na Windows
Canopy pyta w trybach `ASK` i `ACCEPT_EDITS`. Na Windows uwzględnia również
zgody na turę i wątek. W `FULL_AUTO` i `FULL_ACCESS` nie wyświetla pytania.
`READ_ONLY` blokuje te operacje.
Dla `agent-desktop · desktop_background` karta i historia pokazują czynność,
wyróżnioną nazwę aplikacji i rozpoznany typ kontrolki. Opis wskazuje blokadę
Maca i pomija wpisywaną wartość. Dostępne są tylko **Allow once** i **Deny**.
Bez nazwy aplikacji lub opisu można tylko odmówić.
Dla `agent-desktop · desktop_request_elevated_input` karta pokazuje **Allow once**
i **Deny**. Jeśli gateway przesyła `desktopInputScopes: true`, w grupie **All apps
on this computer** można też wybrać **Allow for this turn** lub **Always allow in
this thread**. Wybór trafia do `AnswerInteractionRequest.desktop_input_scope`
(`TURN` lub `THREAD`). Brak danych aplikacji pozwala tylko odmówić.
Historia rozróżnia ręczną decyzję, zgodę na turę lub wątek oraz decyzję
wynikającą z trybu uprawnień (**allowed automatically**).
Formularze MCP obsługują płaski schemat string/number/integer/boolean, wymagane
pola, Submit i Decline. Pytania nie mają osobnego limitu liczby kroków ani listy
dozwolonych nazw narzędzi: używają dokładnie parsera web, także dla prostego promptu.
Karty ze znanym terminem (`Interaction.expires_at`, `BotApproval.expires_at`) pokazują
„Expires in m:ss” (bursztynowe przez ostatnie 25 s), a przy zerze „Expiring…”, dopóki
gateway nie oznaczy prośby jako wygasłej; licznik używa zegara telefonu. Wygasła prośba
wątku znika jak w web. Karta bota widziana w czasie oczekiwania zostaje do końca wizyty
z „Expired. The bot no longer needs an answer.” bez akcji; spóźnioną odpowiedź gateway
odrzuca, a karta pokazuje „This request expired. No answer was sent.”. Picker modeli
pokazuje same nazwy, bez opisów modeli.
Kompozytor oferuje wysyłanie, stop oraz wybór modelu, wysiłku i uprawnień.
Pasek zaczyna się od załączania. Model i wysiłek mają skrócone etykiety, np.
`6.2 Astra` i `XHigh`. Czytnik ekranu podaje pełne nazwy. W menu modelu można
dotknąć pozycji suwaka lub przeciągnąć uchwyt.
Tryb shell zastępuje te kontrolki komunikatem. W czacie bota dłuższy szkic zwiększa wysokość pola do 160 dp, a kolejne wiersze przewijają się wewnątrz. Podczas odpowiedzi obok wysyłania pojawia się przycisk zatrzymania.
W wątku okrągły przycisk wysyłania ma kolor `action` jak w web. Puste pole podczas tury zamienia go w stop. Gdy tura trwa
i jest wiadomość, przycisk dzieli się jak webowy `SteerSendButton`: główna część „Steer” albo
„Queue” (według Settings → Threads → Conversation → Messages) wysyła w preferowany sposób, przytrzymanie
w drugi, a chevron otwiera menu „How to send” z „Steer into this turn” i „Queue for the next
turn” oraz opisem każdej drogi. Przycisk ma stałą minimalną szerokość, więc zmiana etykiety
nie przesuwa pól. Wzmianki działają jak w web:
`/` komendy, `$` skille i pluginy z `ListMentionCatalog` (raz na zakres), `@` pliki
(`SearchFiles`) i role projektu (`GetProjectAgentRoles`), a `#` wątki (`SearchThreads`) pokazują listę nad kompozytorem, a wybór wstawia
plakietkę w miejsce wpisanego zapytania (`features/composer/useMentionSuggestions.ts`).
Ustawienie **Agent roles** w **Settings → Threads → Sandbox and subagents** jest
domyślnie wyłączone. W ustawieniach projektu, na karcie **Threads** w sekcji
**Thread defaults**, można odziedziczyć tę wartość lub wybrać **On** albo **Off**. Po wyłączeniu ról aplikacja nie pobiera
ich katalogu. Jeśli w szkicu została rola wątku lub wzmianka o roli, kompozytor
zachowuje treść i wskazuje, co usunąć przed wysłaniem. Przełącznik nie wpływa
na zwykłe delegowanie zadań przez agenta. Pasek skrótów mobilnego kompozytora przewija się poziomo na wąskim ekranie. Gdy model nie obsługuje poziomu
reasoningu z definicji roli, selektor kieruje do wyboru obsługiwanego poziomu
lub innego modelu.

Listy sugestii w wątku (także bocznym), New thread i czacie bota oraz panel zadań w tle
korzystają z `ui/AnchoredOverlay`. `ScreenFrame` ma host portalu w tym samym natywnym oknie;
otwarcie nie przenosi fokusu pola do nowego `Modal` i nie zamyka klawiatury. Pomiar kotwicy
na wątku UI śledzi klawiaturę, przewijanie i obrót. Powierzchnia jest nieprzezroczysta, ma
obramowanie i delikatny cień. Wysokość wynika z treści, z limitem 40% widocznego viewportu,
dostępnego miejsca nad kotwicą i 320 dp (sugestie: 280 dp). Treść przewija się wewnątrz,
z widocznym natywnym wskaźnikiem i stałym prawym gutterem 12 dp, bez zmiany szerokości wierszy.
Dotknięcie poza nakładką jest konsumowane i ją zamyka. Zamykają ją też przycisk Close,
gest w dół (po powrocie listy na początek), accessibility escape i Android Back. Gdy IME
przechwyci Back, zamknięcie klawiatury zamyka również nakładkę. Panele zasobnika izolują
czytnik ekranu i przy zamknięciu przywracają fokus nagłówka; sugestie zachowują dostęp do pola.
Wejście/wyjście skaluje od dolnej krawędzi przez `fast`/`quick`; ograniczenie ruchu pomija animację.
Przy widocznej wysokości poniżej 320 dp po odjęciu nagłówka `ComposerViewport` chwilowo
pokazuje jednoliniowe pole i chowa toolbar, pozostawiając miejsce na listę nad nim. Nie zależy
to od otwarcia nakładki. Formularz tworzenia wątku bocznego pozostaje osobnym arkuszem
bez listy sugestii; po utworzeniu korzysta ze wspólnego ekranu wątku.
Menu akcji wątku ma „New side thread” (ten sam projekt, worker, folder, agent i model; opcjonalnie
historia wątku głównego; full access przechodzi w full auto).
W tym samym menu można [ustawić cel](#cel-wątku).

Settings → Connectors i panel wątku pokazują status kont jak web; konto z błędem testu
ma jego komunikat i „Show details” z technicznym opisem.

Synchronizacja wątku zastępuje znak projektu w nagłówku ikoną `arrow-path`, bez nowego
wiersza nad kompozytorem ani przesunięcia tytułu lub przycisków. Krótsze niż 500 ms
odświeżenia nie pokazują ikony. Obrót trwa 2 s, a ograniczenie ruchu pozostawia
statyczny glif; wejście i wyjście używają przenikania `quick`. Etykieta dostępności
„Syncing…” jest ogłaszana dopiero po 2 s nieprzerwanego stanu. Pozostałe noty nad
kompozytorem i informacja o niedostępnym komputerze zachowują własne miejsca.

W istniejącym wątku gateway ogłasza możliwość przełączenia przez
`Thread.canSwitchProvider`. Selektor grupuje modele według dostępnych instancji
tego workera i pomija cele niezgodne z uprawnieniami lub przypisanym sandboxem.
Wybór innej instancji aktualizuje szkic, przywraca domyślny wysiłek wybranego
modelu i czyści wybór prędkości. Wysłanie wiadomości przekazuje wybór, oczekiwaną sesję i identyfikator jej przypisania
do `SwitchThreadProvider` w jednym żądaniu. Jeśli tura jeszcze trwa,
wiadomość czeka w kolejce. Kolejna wiadomość dziedziczy profil oczekującej zmiany
i korzysta z jego katalogu modeli. Ponowienie po utracie potwierdzenia odtwarza zapisane
żądanie. Starszy gateway lub worker udostępnia tylko modele bieżącej instancji.
Gdy instancja zapisana w szkicu przestaje być dostępna, **Use thread model**
przywraca wybór dla wątku i zachowuje tekst oraz załączniki szkicu.

Przy ostatniej nieudanej turze z limitem użycia **Continue with…** otwiera
selektor alternatywnych instancji. Użytkownik wskazuje model, może zmienić oferowany wysiłek i prędkość,
a następnie zatwierdza **Continue**.
Telefon przekazuje identyfikator nieudanej tury, a wpisana w kompozytorze wiadomość
pozostaje w szkicu. [Zmiana dostawcy w wątku](thread-provider-switching.md)

**New thread** dzieli geometrię z otwartym wątkiem. [Układ kompozytora i wybór
środowiska](#szkice-i-kompozytor). Ustawienia startowe dziedziczą wartości
projektu nad Settings → Threads (`domain/new-thread-choices`). Przy otwieraniu bez wskazania
projektu domyślny workspace z ustawień ma pierwszeństwo przed projektem wybranym ostatnio
w pickerze lub przy wysłaniu nowego wątku na tym urządzeniu. Po ustaleniu położenia
otwarty formularz zachowuje projekt i workspace także podczas aktualizacji listy wątków.
Jeśli zapisany wybór dociera później z połączonego komputera, kompozytor może go
przywrócić do chwili wpisania wiadomości lub ręcznego wyboru miejsca.
Ustawienie agenta
„Last used” jest domyślne dla nowego konta; istniejący jawny wybór agenta pozostaje stały.
Stały agent projektu je zastępuje, a projekt
może też jawnie wybrać ostatniego agenta albo odziedziczyć ustawienie konta.
Profil i model w ustawieniach są ukryte podczas korzystania z ostatniego agenta.
Nowy wątek bierze dostawcę, profil i model z ostatniej własnej wiadomości użytkownika,
nie z aktywności agenta ani zakończenia tury. Jawne wybory szkicu mają pierwszeństwo.
`GetOverview` i snapshot mobilny przekazują też ostatni wybór z wątków zarchiwizowanych,
więc ponowne uruchomienie zachowuje tego samego agenta. Bieżące metadane danego wątku
zastępują zapisany wybór, także po wycofaniu wiadomości lub usunięciu wątku.
Snapshot połączonego komputera porównuje także jego ostatni wybór z wyborem innych
komputerów; usunięcie połączenia usuwa wskazanie z tego komputera. Zmiana lub usunięcie
zapamiętanej wiadomości odświeża wskazanie, aby odnaleźć poprzedni wybór w archiwum.
Odłączenie komputera z zapamiętanym wyborem lub zastąpienie jego snapshotu także
odczytuje bieżący wybór z gatewaya, uwzględniając archiwa pozostałych komputerów.
Brak modelu w katalogu wybiera oferowany model domyślny; aliasy są akceptowane.
Poziom rozumowania wraca tylko dla tego samego dostawcy i profilu, jeśli model go obsługuje.
Uprawnienia pochodzą wyłącznie ze szkicu albo ustawień konta/projektu.
Panel modeli nowego wątku otwiera „Favorites”, jeśli wybrany worker oferuje
ulubione. W pozostałych przypadkach otwiera kartę instancji wybranego modelu.
Wpisanie zapytania przeszukuje wszystkie instancje, również poza ulubionymi.
Picker workera pokazuje płaską listę jak w web: dostępne workery najpierw, potem pozostałe,
w obu grupach po nazwie. Kropka i opis pokazują stan oraz system, a cichy sufiks komputera
rozróżnia tylko powtarzające się nazwy. Zamknięta kontrolka pokazuje samą nazwę workera.
Wspólny helper `domain/worker-choices` porządkuje wybory bez zmiany kwalifikowanych id;
pickery botów, harmonogramów i ustawień stosują te same reguły, zachowując ograniczenia domu.
Settings → Workers nadal grupuje komputery jako widok zarządzania.
Snapshot telefonu zawiera już ich workery, projekty i wątki
oraz `computers`; zdarzenia `computer`, `computer_removed` i `computer_snapshot` je odświeżają
(`state/overview.tsx`). Worker na komputerze, z którym ten nie ma teraz połączenia, jest
wyszarzony z powodem z web („Studio Mac is unreachable since 6:45 AM.”); reguły obecności są
wspólne w `@canopy/domain/computer-presence`. Gdy worker obsługuje worktree, a katalog jest
repozytorium (`ListGitRefs`), pod pickerami są „Current checkout” / „New worktree” / wcześniejsze
worktree oraz gałąź; dla nowego worktree to wybór ref bazowego (Branches, Remote branches).
Domyślny tryb pochodzi z ustawień worktree, a `CreateThread` dostaje `workspace_mode`,
`base_ref` i `worktree_id` jak z web.

W nowym i istniejącym wątku oraz w formularzu wątku bocznego można wpisać `#`
lub otworzyć wspólną listę z menu **+ → Mention**.
**Threads** przeszukuje tytuły przez `SearchThreads`. **Issues** i **Pull requests**
wyszukują po kluczu, numerze, tytule lub adresie przez `SearchIssues`
z zakresem wątku lub wybranego workspace’u. Każdy wynik można wybrać od chwili,
w której się pojawi. Dla zapytania `#123` grupa z dokładnym numerem GitHub
pojawia się przed innymi trafieniami z trackerów. Awaria jednego źródła
pozostawia dostęp do pozostałych wyników i pozwala ponowić wyszukiwanie.
Dla źródeł zewnętrznych lista pokazuje tytuł, klucz, system, konto i status.
Szkic i wysłana wiadomość zachowują opis, adres oraz rodzaj wybranej pozycji.
Zgłoszenia Jira i Linear mają zapis `#ABC-123`, a zgłoszenia i pull requesty GitHub
– `owner/repo#123`. Dotknięcie ich plakietki w wysłanej wiadomości otwiera źródło.

Pliki (zdjęcia z `expo-image-picker`, dokumenty z `expo-document-picker`, odczyt przez
`expo-file-system`) trafiają do `UploadAttachment` od razu po wyborze, z limitami gatewaya
z GetSettings; wiadomość z plikami zachowuje wybór steer/queue. Gdy dom nie obsługuje
sterowania plikami, gateway odkłada wiadomość do kolejki i zwraca wyjaśnienie.
Jak w web, wybrany plik wstawia
plakietkę `[nazwa]` w miejscu kursora (wzmianka ATTACHMENT, `features/composer/message-value.ts`):
TextInput dostaje fragmenty tekstu jako dzieci, więc plakietka jest zabarwionym zakresem.
Edycja dotykająca plakietki usuwa ją w całości razem z plikiem; tekst wpisany w jej środek
trafia za nią. Pole tekstowe nie pokazuje postępu, dlatego pliki wysyłane lub odrzucone mają
nad tekstem chip ze stanem i przyciskiem Remove; zapisany plik ma już tylko plakietkę. Wysłana
wiadomość pokazuje plakietki w tych samych miejscach (`Turn.mentions`), a chipy tylko dla plików
spoza tekstu. Kolejka ma stały nagłówek „N queued” w zasobniku (web: `QueuePanel`),
a po dotknięciu pokazuje panel z wierszem na własną wiadomość użytkownika w kolejności startu (reguły
`@canopy/domain/queue` wspólne z web), tekst do trzech linii z nazwami plakietek, ostrzeżenie,
gdy steer nie wszedł do tury, oraz akcje: Steer z ikoną i widoczną etykietą (`SteerQueuedTurn`, tylko gdy tura trwa, także
z plikami), Delete (`DeleteQueuedTurn`, toast z „Undo” przez 8 sekund, `RestoreQueuedTurn`)
i „…”, w osobnym rzędzie pod tekstem. Cele akcji mają co najmniej 48 dp z hit slopem
i nie nakładają się na siebie. Menu „…” otwiera się nad listą i po zamknięciu wraca
do kolejki; ma notę „Runs with …” z nadpisaniami (model, effort, uprawnienia, pliki,
cytaty), Edit message, przesuwanie o jedno miejsce i na początek/koniec (`ReorderQueuedTurns`)
oraz „Turn on/off queueing” (domyślne zachowanie podczas tury). Edit message zamyka menu
i listę przed pokazaniem edytora
z tymi samymi plakietkami (`EditQueuedTurn` z `mentions_complete`, linia „‹name› leaves the
message when you save.”). Zmiany widać od razu (`useQueue`: lokalna kolejność, ukryte usunięte
i wysterowane); odpowiedź gatewaya trafia do snapshotu, a odmowa przywraca stan i mówi
dlaczego w toaście. Chip „N running in background” (web: `BackgroundTasksChip`) stoi nad
zasobnikiem przy lewej krawędzi, gdy działają zadania w tle wątku; otwiera nakładkę z działającymi
zadaniami (status, „Show full output”, „Stop task”), która zamyka się razem z ostatnim. Settings → Threads edytuje
domyślny workspace, agenta i uprawnienia.
Są tworzenie wątku, rename/archive/unread, wyszukiwanie treści, zwinięta praca/narzędzia,
subagents i panel worker/cwd/model/status/schedules/lineage/connectors.

Zarchiwizowany wątek pokazuje „This thread is archived” zamiast kompozytora.
„Unarchive” przywraca kompozytor w otwartym wątku. Dla wątku zarchiwizowanego
wraz z rodzicem przycisk „Unarchive with parent” przywraca oba wątki.

Wątek z `worktree.removedAt` pokazuje „This thread is read-only” zamiast kompozytora,
także gdy jest zarchiwizowany lub zaimportowany jako historia. Historia pozostaje czytelna;
brak katalogu blokuje wysyłanie, sugerowane odpowiedzi, rewind, forki/wątki boczne,
zmianę gałęzi, cele, harmonogramy, podgląd automatyzacji oraz edycję plików.
Metadane, archiwizacja, usuwanie i nawigacja po historii zachowują swoje akcje.
„Continue work” otwiera arkusz „Continue in a new worktree” z istniejącym pickerem Base ref
(Branches / Remote branches), zasilanym przez `ListGitRefs` źródłowego workspace'u.
Domyślnie wybiera zachowaną gałąź, potem poprzedni `baseRef`, gałąź domyślną, bieżącą
lub pierwszy dostępny ref, jeżeli wcześniejsze nie istnieją. Arkusz nazywa brak workspace'u, nieaktywny worker,
nieosiągalny komputer i brak obsługi worktree; ma ładowanie, ponowienie oraz szczegóły błędów.
`ContinueThreadInWorktree` tworzy nowy wątek główny we własnym zarządzanym worktree
tego samego projektu/workspace'u/workera i zachowuje ustawienia agenta.
Przenosi ograniczony fragment historii jako kontekst bez inferencji po naciśnięciu.
Źródło pozostaje bez zmian i nie wymaga odarchiwizowania; lokalne niezacommitowane
pliki nie są odtwarzane. Powtórne naciśnięcie podczas żądania jest blokowane,
a po błędzie o nieznanym wyniku ten sam `clientRequestId` i ref pozostają do ponowienia,
także po zamknięciu i ponownym otwarciu arkusza. Jawne odrzucenie żądania odblokowuje
wybór innej bazy i odświeżenie refów. Sukces otwiera utworzony wątek.
Dostępność wymaga zgodnego gatewaya i workera; wydania przechodzą przez nightly, beta i stable.

Menu akcji wątku można otworzyć w nagłówku, a poza trybem Custom również przez
przytrzymanie wiersza w panelu bocznym. Pozwala przypiąć lub odpiąć wątek, zmienić
lub ponownie wygenerować tytuł, zmienić stan przeczytania, zarchiwizować, przywrócić
lub usunąć wątek. Lokalny wątek zachowuje też „Move to a computer”.
Potwierdzenia korzystają z preferencji użytkownika. Na gałęzi rozwojowej (2026-12-01)
Delete od razu trwale usuwa wątek wraz z jego wątkami bocznymi. Po usunięciu nie ma akcji „Undo”.
Przesunięcie wiersza w lewo archiwizuje wątek, a w archiwum przywraca go tą samą akcją
co menu. Gest działa też dla wątków bocznych. Krótkie lub anulowane przesunięcie wraca
do początku. Pionowe przewijanie i dotknięcie zachowują swoje działanie.
Swipe archiwizacji zawsze wymaga potwierdzenia, niezależnie od preferencji „Confirm archive”;
brak połączenia blokuje skrót tak samo jak menu. Toast „Thread archived"
z „Undo” cofa archiwizację przez `SetThreadArchived`, bez wznawiania tur i harmonogramów.
Gest korzysta z istniejących React Native PanResponder i Reanimated, bez zmian zależności
natywnych i fingerprintów EAS. Ograniczenie ruchu wyłącza animację powrotu wiersza.
Panel szczegółów pokazuje sumy tokenów i koszt własnych tur (bez odziedziczonych),
z oznaczeniem „loaded turns” przy niepełnej historii, oraz ostatni zgłoszony limit okna kontekstu.
„Copy” kopiuje osobno katalog roboczy i ścieżkę worktree przez `expo-clipboard`.
Linki do harmonogramów i zarządzania worktree otwierają Settings z zakresem tego wątku
lub worktree. Lista zadań w tle pozostaje dostępna w szczegółach po zakończeniu tury;
pokazuje ikonę stanu, nazwę w jednej linii, czas trwania i wiek zakończenia przy prawej
krawędzi. Działające zadanie ma widoczny przycisk Stop, zakończone wykorzystuje pełną
szerokość wiersza. Etykieta dostępności zawiera pełną nazwę, stan i kod wyjścia;
dotknięcie wiersza otwiera pełny wynik. To zmiana wyłącznie JS.
Arkusz `Thread details` zachowuje gęstość chrome także na telefonie: ma kompaktowy
nagłówek, sekcje bez kart z obramowaniem i jednoliniowy wiersz workera ze stanem
po prawej. Kolejność sekcji odpowiada web/desktop: położenie, pull requesty,
zadania w tle, watchdogi, aktywne sekrety, harmonogramy, connectory i powiązane wątki.
Puste zadania w tle i lineage nie zajmują miejsca. Linkowanie i tworzenie PR są
małymi akcjami nagłówka z pełnymi etykietami dostępności; zarządzanie harmonogramami
pozostaje akcją wiersza. Opis źródła i warunków automatycznej archiwizacji rozwija
ikona informacji; zapis nadal używa nadpisania wątku i domyślnych wartości projektu/konta.
Układ i przełącznik korzystają ze wspólnej skali, kolorów motywu i ruchu z obsługą
ograniczonych animacji; zmiana nie wymaga nowego runtime natywnego.
Przy otwieraniu wątku i po wznowieniu połączenia gateway dosyła aktywne zadania
w tle niezależnie od historii. Można je zatrzymać od razu. Doładowanie starszych
wiadomości nie powiela wierszy. Starszy gateway pokazuje tylko zadania z wczytanej historii.
„Show full output” korzysta ze wspólnego `TextViewer`, także dla wyniku zapisanego jako blob.

Przycisk **N watching** nad kompozytorem otwiera listę aktywnych watchdogów.
Sekcja **Watchdogs** w szczegółach wątku pokazuje także ostatnio zakończone obserwacje.
Po rozwinięciu wiersza widać pełną nazwę i warunek obserwacji. Jeśli są dostępne,
poniżej pojawiają się polecenie, dopasowana linia i końcówka wyjścia.
Zatrzymanie watchdoga uruchamiającego polecenie kończy też to polecenie.
Przy obserwacji istniejącego zadania lub procesu kończy się tylko obserwacja.

Settings → Threads → Thread list → Sidebar ma jedno pole „Group by”: „None”, „Project”
i „Project & worktree”. Wybór zapisuje oba istniejące pola preferencji lokalnych
atomowo; reset przywraca „None”. Dotychczasowe `groupByProject=true` z brakującym
polem worktree nadal oznacza „Project”. „Project order” jest nieaktywne dla „None”.
Nagłówki projektów mają znaki z inicjałami, a podgrupy pokazują gałąź lub nazwę katalogu
oraz liczbę wątków. Oba poziomy można zwinąć niezależnie; zapis należy do telefonu
i parowania. Wyszukiwanie odsłania grupy wyników bez zmiany zapamiętanego zwinięcia.
Wcięcia po 20 dp i pionowe linie pokazują projekt → worktree → wątki.

W **Settings → Threads → Thread list → Sidebar** przełącznik **Not started by you**
grupuje wątki botów, agentów, harmonogramów i automatyzacji. Domyślnie jest wyłączony.
Po włączeniu zwinięta sekcja z licznikiem pojawia się przed Snoozed, niezależnie od
położenia Working. Każdy bot i każdy wątek źródłowy ma własną zwijaną grupę z licznikiem.
Harmonogramy i pozostałe automatyzacje mają osobne grupy. Przypięcia i wątki czekające
na odpowiedź użytkownika pozostają widoczne. Wyszukiwanie rozwija pasujące wyniki.
Telefon zachowuje ustawienie oraz stan sekcji i grup dla danego parowania.
Przytrzymaj wątek i wybierz **Detach from thread**, aby przenieść go między własne
wątki i wyłączyć wspólną archiwizację ze źródłem. **Reattach to thread** cofa tę zmianę.
Gateway zapamiętuje wybór dla wszystkich urządzeń.
[Reguły grupowania](threads.md#not-started-by-you)

Threads → Thread list → Confirmations zapisuje na koncie preferencje potwierdzania odpinania,
archiwizacji i usuwania. Gdy działa tylko moduł Bots, General udostępnia potwierdzenia
odpinania i archiwizacji botów oraz rozwiązywanie konfliktów tych ustawień.

Obok wyszukiwania „Sort threads” otwiera wybór kolejności, a „Filter by project”
otwiera wybór jednego projektu. „All projects” czyści filtr. Przy więcej niż sześciu
projektach menu filtra udostępnia „Search projects”. Oba menu otwierają się
przy swoich przyciskach i oznaczają bieżący wybór.

Karty pod projektem nie powtarzają jego nazwy ani znaku. Pod worktree pomijają też
katalog i gałąź. Nazwa i ikona workera znikają wyłącznie dla jedynego niezrewokowanego
lokalnego workera wbudowanego w desktop, bez połączonych komputerów; status offline
tego nie zmienia. Worker serwera lub dodatkowy worker nadal jest widoczny.
W wariancie worktree z ukrytym workerem tytuł, status, oznaczenia i dostawca zajmują
jeden wiersz z minimalnym celem dotykowym 48 dp. Flagi, pull requesty i szkice stoją
po prawej za statusem. Brak ikony chmurki i spinnera pracy; status tekstowy pozostaje,
a oczekiwanie i zadania w tle zachowują oznaczenia. Pinned, Needs attention, Working,
Not started by you i archiwum zachowują pełną tożsamość projektu. Kolejność Custom pozostaje wewnątrz
sekcji i worktree, poza przeniesieniem do Pinned.

Sidebar korzysta z tych samych reguł co web w `@canopy/client-state/sidebar-threads`,
`sidebar-entries`, `thread-tree` i `thread-activity`: subagenci nie mają osobnych głównych
wierszy (także przypięci), a pytania kierowane do użytkownika oznaczają ich rodzica.
Wątki boczne użytkownika są zagnieżdżone pod rodzicem; przypięty wątek boczny występuje
tylko raz, jako główny wiersz. Na telefonie można rozwinąć je bez otwierania wątku.
Wyszukiwanie tytułu wątku bocznego pokazuje rodzica. Archived używa wspólnego pagera
`@canopy/client-state/archived-threads`, filtrów projektu i wyszukiwania po stronie gatewaya;
archiwalne wątki boczne pozostają w Previous agents pod rodzicem. Powiadomienia o wyniku
subagenta zostają wewnątrz wątku, a pytanie do użytkownika wywołuje jeden alert rodzica.

„Thread options” obok wyszukiwania łączy filtr projektów z trybami „Last activity”,
„Created” i „Custom”. Wybór jest lokalny dla urządzenia, domyślnie Last activity;
znaczniki odpowiedzi i klucze kolejności pochodzą ze wspólnego `thread-order`.
W Custom przytrzymanie przez 350 ms i ruch co najmniej 6 dp rozpoczynają przeciąganie.
Chwyt obejmuje tylko główny wiersz: zagnieżdżony wątek boczny nie podnosi rodzica.
Wiersz ma wtedy osobny przycisk „Thread actions”. Menu oferuje Move up/down/to top/to
bottom, a akcje dostępności increment/decrement przesuwają w dół/górę.
Przesuwanie pozostaje w sekcji oraz projekcie; wyjątek to Pinned. Górna strefa
pokazuje „Drop here to pin” / „Release to pin”, a wyciągnięcie przypiętego wątku
respektuje Confirm unpin. Anulowanie potwierdzenia niczego nie zapisuje.

Gest używa zainstalowanego gesture-handler 3 (`usePanGesture`) i Reanimated 4.
Geometrię zgłaszają tylko zamontowane komórki FlatList. Kopia wiersza, linia celu
i przewijanie krawędzi działają na wątku UI; JS otrzymuje tylko podniesienie do
nakładki i zakończony ruch. Wspólny detektor pozostaje zamontowany podczas
przewijania, nawet gdy komórka źródłowa opuści okno wirtualizacji. Wiersze zachowują
`memo`, a zapis stosuje jedną odpowiedź ReorderThread bez odświeżania listy.
Animacja rozmieszczenia korzysta z tokenów i systemowego ograniczenia ruchu;
pętla zatrzymuje się w tle. Nie dodajemy modułu haptyki: aplikacja go dotąd nie używa.
Callback klatek rejestruje się dopiero po aktywacji przeciągania i wyłącza po jego
zakończeniu lub anulowaniu. Sam wybrany tryb Custom nie utrzymuje zegara UI;
spóźniony start po zakończeniu gestu ponownie sprawdza aktywny wiersz.

Wiersz podczas pracy pokazuje po prawej etykietę i czas, np. „Working 10m”. Czas z `formatAge`
pochodzi z `lastActivityAt`, a w razie jego braku z `createdAt`. Tytuł i metadane
zachowują zwykły kontrast; sam stan pracy nie dodaje tła. W szerokim układzie tło
zaznaczenia wskazuje tylko otwarty wątek, także podczas pracy. Pierścień pracy
dzieli geometrię i kolory z web (`@canopy/ui/thread-row`); animacja Reanimated
działa na wątku UI i zatrzymuje się w tle oraz przy systemowym ograniczeniu ruchu.
Jeden zegar aplikacji aktualizuje wyłącznie zmieniony tekst statusu, nie listę ani
cały wiersz. Szczegóły pomiarów: [client-performance.md](client-performance.md).
Zachowane ekrany stosu otrzymują zakres widoczności zgodny z fokusem nawigacji;
ukrycie nadrzędnego stosu zatrzymuje również dekoracje i zegary jego dzieci.
Odliczanie próśb, potwierdzeń, parowania i reconnect używa tego samego zegara.
Timery odczytów panelu wątku, PR, importu i diagnostyki są usuwane poza widocznym
ekranem lub foreground. Zawieszenie usuwa je już w zdarzeniu AppState; raportowanie
diagnostyki anuluje także trwającą wysyłkę. Powrót przywraca zwykły rytm bez
odtwarzania pominiętych ticków. [Synchronizacja historii](#synchronizacja-historii-wątków)
ma własne limity do 6 dodatkowych odczytów na minutę na liście i do 2 podczas czytania.
Podpis miejsca używa wspólnego `threadPlace`: „scratch folder”, HEAD worktree
(gałąź lub detached commit), potem nazwa katalogu. Inicjały i ton znaku projektu
są wspólne; neutralny znak w ciemnym motywie używa stopnia 300, tak jak web.

Na widocznej liście wątków zwinięta sekcja **Archived** pobiera z gatewaya
tylko licznik. Dopiero rozwinięcie sekcji uruchamia pobieranie stron wraz
z wątkami bocznymi. Ukrycie listy lub przejście aplikacji w tło anuluje
trwający odczyt. Po powrocie aplikacja ponawia przerwane odświeżenie.

Po rozwinięciu **Archived** nagłówek i wiersze archiwum pojawiają się tuż za
pozostałymi wątkami. Gest rozpoczęty w dowolnej z tych sekcji przewija całą listę.
Tapnięcie **Archived** od razu rozwija lub zwija sekcję. Telefon zapamiętuje ten wybór.
Osobny cache `Paths.cache/archived-threads-v1` zachowuje ostatnio odczytane
strony dla najwyżej 8 filtrów, razem z metadanymi projektów i workerów.
Na jeden filtr przypada najwyżej 1 MiB. Jeśli same identyfikatory i teksty wątków
bocznych przekraczają ten limit, aplikacja pomija kodowanie strony. Pozostałe strony
koduje w małych partiach, oddając między nimi czas na obsługę gestów. Przekroczenie
limitu podczas kodowania przerywa zapis bez pozostawienia części strony na dysku.
Cache archiwum i historii używają tego samego atomowego adaptera. Oba są przypisane
do urządzenia i odcisku certyfikatu. Rozparowanie i cofnięcie dostępu zamykają cache
przed usunięciem plików. Archiwum nie zajmuje miejsca w LRU transkryptów.
Zapisane strony pokazują się przed odświeżeniem; brak danych daje kompaktowe skeletony.
Przy braku połączenia lub nieaktualnych danych sekcja pokazuje „Showing saved threads”.
Filtry projektu i tytułu działają także na zapisanych wierszach; pełne wyniki wyszukiwania
uzupełnia gateway. Wiersze lokalne i połączonych komputerów trafiają do jednej
wirtualizowanej FlatList, a koniec listy doczytuje kolejną stronę. Nowe archiwa są
wstawiane w kolejności kursora bez ponownego sortowania całości. Jawne zdarzenia
archive/unarchive/delete i unlink aktualizują cache; sama nieobecność komputera nie
usuwa zapisanych wątków. Zmiana podczas pobierania unieważnia starszą odpowiedź,
więc nie przywraca usuniętego lub odarchiwizowanego wiersza.
Obecne API `ListArchivedThreads` zwraca tylko lokalne archiwum. Mobile zachowuje
wiersze partnerów poznane przez zdarzenia overview i nie usuwa ich po lokalnym odczycie;
pełna historia archiwum partnera nadal jest dostępna na jego komputerze.

Settings zajmuje osobną, nieprzezroczystą trasę ponad całym workspace'em. Sidebar i wątek
pod spodem zachowują szerokość przy otwieraniu i zamykaniu. Android przesuwa Settings
od dołu bez przenikania tekstu; iOS używa natywnego przejścia stosu i gestu od lewej
krawędzi. To animacje platformy, bez własnych czasów. Ograniczenie ruchu wyłącza je.
Stos workspace'u na szerokim oknie zamienia wątki i boty od razu, w przyciętym panelu
obok sidebara; nie przesuwa ani nie rozjaśnia starego widoku nad listą.

Sekcje Settings mają wspólną powłokę i jeden wpis na stosie nawigacji. Na telefonie
nazwa bieżącej sekcji w nagłówku otwiera arkusz z wyszukiwaniem i zaznaczonym wyborem.
Na szerokim oknie ta sama lista zostaje obok treści. Przełączenie sekcji zachowuje
zapytanie, przewinięcie listy i osobną pozycję treści odwiedzonych sekcji.
Powrót do Providers lub Worktrees odtwarza wybrany zakres zmian. Rozwinięte
karty workerów i narzędzi pozostają otwarte do zamknięcia Settings.
Pierwsza wizyta zaczyna się u góry. Back Androida zamyka otwarty arkusz wyboru sekcji.
Po zamknięciu arkusza Back wraca do ekranu, z którego otwarto Settings.
Gest od lewej krawędzi w iOS i krzyżyk w nagłówku również zamykają całe Settings.
Wejście do wątku bocznego ze szczegółów lub panelu subagentów
oraz wejście do rozmowy botów dodaje trasę do stosu workspace'u; Back wraca do
bezpośredniego poprzednika. Wybór z sidebara na szerokim oknie nadal zamienia trasę
bez historii pomiędzy wyborami. Arkusze botów mają własne
`onRequestClose`: ustawienia wracają do szczegółów, szczegóły do czatu. Parowanie jest
dostępne wyłącznie bez sesji; zakończenie lub usunięcie parowania usuwa niepasujące
trasy z historii. Back Androida w skanerze wraca najpierw do wypełnionego formularza.

Settings używa wspólnego rejestru sekcji z grupami Preferences, Workspace, Agents,
Connections i System. Widoczność sekcji zależy od włączonych modułów i możliwości gatewaya.
Od 600 dp pokazuje listę obok treści. Zmiany konta zapisuje
bezpośrednio przez owner-scoped GatewayService. Agent environment ma zakładki **Instructions**,
**Skills**, **Plugins** i **Computers** widoczne podczas przewijania. Dotknięcie wiersza
otwiera edycję lub przegląd. Menu wiersza pokazuje szczegóły przypisań i dodatkowe
czynności. **Select** w zakładce **Skills** włącza zaznaczanie skilli do wspólnej
instalacji lub usunięcia. **Run custom installer** uruchamia wklejone polecenie
na wybranym workerze obsługującym terminal. Telefon pokazuje wyjście oraz pole
odpowiedzi i klawisze sterujące do obsługi monitów. Po zakończeniu można wybrać
wykryty folder i przejść do przeglądu plików oraz przypisania skilla. Szczegóły:
[środowisko agentów](agent-environment.md#dodawanie-i-edycja-w-interfejsie).

Formularze obejmują projekty/workspace'y,
harmonogramy, polityki worktree, instrukcje/skille/pluginy, instancje dostawców, proxy,
konektory, workery, urządzenia i połączone komputery. Zapis używa wersji/revizji gatewaya;
po konflikcie odświeża dane i zachowuje szkic do poprawienia. Sekrety połączeń pozostają
write-only; UI pokazuje obecność i pozwala zastąpić/usunąć wartość. Plugin wymaga osobnego
potwierdzenia dokładnego checksumu. Rozwiązywanie driftu używa obejrzanego checksumu.
Nagłówki konektora mają osobne jednoliniowe pola z natywnym maskowaniem oraz akcje
dodania, usunięcia i jawnego wklejenia całego zestawu. Wklejenie zachowuje podziały
wierszy; błąd zapisu nie czyści tokenu, nagłówków, client secret ani kodu OAuth.
W modalnych formularzach pierwszy Android Back chowa klawiaturę i usuwa fokus pola,
zachowując edycję; kolejne cofnięcie zamyka arkusz.
Keybindings jest wyszukiwalną listą domyślnych skrótów webu i desktopu.
Skróty konfiguruje się w kliencie, który je wykonuje. Kontrolki lokalnego procesu Electron i jego updatera są ukryte jak w web
remote. App updates zawiera wersję telefonu oraz instalacje Canopy na komputerach
i workerach. Powiadomienia systemowe i alerty w aplikacji konfiguruje się
dla tego telefonu w Notifications (`/settings/notifications`) z uwzględnieniem uprawnień systemowych
i obsługi relaya przez gateway.
Settings → Agent tools pokazuje gotowość narzędzi Browser, Desktop i Device,
logi instalacji i dostęp poszczególnych workerów. **Session defaults** określa
m.in. domyślną aplikację. W **Worker access → Agent Desktop** każdy worker
ma osobny przełącznik **Allow physical input**, jeśli obsługuje go gateway.
Włączenie wymaga dostępu do Agent Desktop i połączenia z workerem. Cofnięcie
zgody działa też offline. Zmiana obowiązuje od następnej tury.
Wiersz obsługiwanego Maca w karcie **Agent Desktop** zawiera osobny,
domyślnie wyłączony przełącznik **Allow use while locked**. Włączenie wymaga
połączenia z Makiem i dostępu do Agent Desktop. Wyłączyć go można również
po rozłączeniu Maca. Cofnięcie dostępu do Agent Desktop usuwa też tę zgodę.
Podczas operacji przy blokadzie wątek pokazuje **Working while locked**.
Status znika 1,2 s po ostatnim wywołaniu lub od razu po zakończeniu tury
albo utracie połączenia. Nie trafia do historii.

<a id="pamięć-i-nawyki"></a>

Settings → Memory pojawia się, gdy gateway obsługuje listę, zapis i usuwanie notatek.
Lista ma podział na strony i filtr zakresu. Gdy gateway zwraca opcje filtrów, można
również wyszukać tekst notatki albo wybrać konkretny projekt i workera.
Arkusz pokazuje całą notatkę i pozwala zmienić tytuł, treść, aliasy i przypięcie.
Usunięcie wymaga potwierdzenia. Zapis i usunięcie sprawdzają rewizję. Po konflikcie
użytkownik może wczytać aktualną wersję do porównania, zachowując zmienione pola szkicu.

W **Habits → Configure habits** właściciel włącza niezależnie dwie funkcje.
**Learn from repeated requests** proponuje nawyki na podstawie wiadomości
z wybranych projektów. Z sugestii można otworzyć wątki źródłowe.
**Review all memory notes** obejmuje notatki właściciela ze wszystkich projektów,
workerów, botów i rozmów na tym gatewayu. Nie wymaga wyboru projektów.
Aplikacja pokazuje tę opcję, gdy `GetMemoryHabits` zwraca `note_review`.
Obie funkcje korzystają z tego samego harmonogramu, modelu z profilu dostawcy
i poziomu rozumowania. Włączenie którejkolwiek wymaga wyboru modelu.

Pierwszy przegląd notatek zwykle zaczyna się w ciągu 30 sekund od włączenia.
Gateway wysyła treść notatek do wybranego modelu partiami, więc jeden przegląd
może wymagać wielu wywołań. Model porównuje wpisy w obrębie tego samego
zakresu. Szuka m.in. sprzeczności, powtórzeń i nieaktualnych informacji.
Nie weryfikuje faktów w źródłach zewnętrznych. Aplikacja pokazuje daty,
stan przeglądu oraz liczbę notatek ogółem, przejrzanych przez model,
pominiętych i takich, których analiza się nie udała. Gateway może pominąć notatki
z poufną treścią, zmienione w trakcie przeglądu lub pochodzące z wyłączonych modułów.
Nieprawidłowa odpowiedź modelu również wlicza się do nieudanych prób.

Po zaznaczeniu **Review all memory notes** można osobno włączyć
**Use related thread history**. Opcja jest domyślnie wyłączona. Pojawia się,
gdy ustawienia z gatewaya zawierają pole `review_thread_history`. Przy przeglądzie
notatek projektu i workera model może wtedy otrzymać fragmenty wiadomości
właściciela oraz końcowych odpowiedzi agentów i subagentów z powiązanych
wątków, również z archiwum. Wybór projektów do nauki nawyków nie ogranicza
tego przeglądu. Wyłączenie historii usuwa oczekujące sugestie oparte na
wiadomościach. Wyłączenie przeglądu notatek wyłącza też korzystanie z historii.

**Note suggestions** pokazuje do 50 propozycji naraz. Arkusz zawiera
uzasadnienie, treść, zakres i daty notatki oraz ewentualną notatkę źródłową.
Jeśli sugestia odwołuje się do wiadomości, arkusz pokazuje cytat, autora,
datę, tytuł wątku i informację o archiwizacji. Przy włączonym module **Threads**
akcja **Open message** otwiera dokładnie tę wiadomość. W wąskim
układzie powrót przywraca szkic. W szerokim
układzie aplikacja pyta o odrzucenie niezapisanych zmian przed przejściem
z ustawień do wątku.
Właściciel może poprawić proponowaną treść (1–4000 znaków) przed zatwierdzeniem
aktualizacji, skrótu lub doprecyzowania albo odrzucić propozycję.
Usunięcie wymaga dodatkowego potwierdzenia. Żadna sugestia nie zmienia notatki
bez zgody właściciela. Zatwierdzenie odświeża listę notatek. W razie konfliktu
rewizji aplikacja blokuje decyzję i odświeża notatki oraz sugestie.
Akcja `Review suggestions` w powiadomieniu otwiera **Memory → Habits**. Licznik obejmuje
oba rodzaje sugestii dostępnych do przeglądu, także po ponownym połączeniu.
[Refleksja](agent-memory.md#refleksja)

Settings → Import pokazuje przebiegi importu CLI: postęp, datę, liczniki, bieżący wątek i akcje
Cancel, Resume / Retry failed oraz Remove imported items z potwierdzeniem. Aktywny przebieg
odświeża listę co 3 s, gdy aplikacja jest na pierwszym planie. Nieudane przywrócenie pozwala
ponowić usuwanie pozostałych pozycji. Scan computer uruchamia skan CLI workera tego gatewaya;
arkusz pozwala wybrać wątki ze stronicowaniem, filtry, mapowanie katalogów, tryb kontynuacji
i ustawienia/bibliotekę z decyzjami o konfliktach. Kopiowanie wartości sekretów wymaga
osobnego wyboru; wartości nie trafiają na telefon ([import.md](import.md#wejścia-i-telefon)).
Wątek zaimportowany jako historia zamiast kompozytora pokazuje Continue in a new thread;
gateway tworzy nowy wątek z podsumowaniem tej historii, tak jak w web.
Pierwszy snapshot `WatchOverview` zawiera projekty, workery i wątki. Aplikacja zachowuje go
także dla listy montowanej po sprawdzeniu migracji serwera. Jeśli od tego czasu zmieniły się dane
listy albo snapshot nie dotarł w ciągu 500 ms, telefon uruchamia `GetOverview` i `ListThreads`.
Po rozłączeniu odrzuca snapshot oczekujący na odbiór. Sparowany telefon ma **jedną** subskrypcję WatchOverview
(`state/overview-bus.tsx`): overview, ustawienia i współdzielone odczyty słuchają tej samej
szyny, więc gateway otwiera też tylko jedną zdalną subskrypcję na połączony komputer.

Telefon przetwarza ramki w kolejności odbioru. Gdy w buforze czeka wiele ramek,
pętla strumienia po około 5 ms pracy robi przerwę między ramkami, żeby JavaScript
mógł obsłużyć m.in. dotyk. Czas obsługi pojedynczej ramki może przekroczyć ten próg.
W otwartej rozmowie każda partia od razu aktualizuje dane i kursor. Przy napływie
treści klient odświeża widok po 100 ms od pierwszej zmiany w grupie. Osiągnięcie
bieżącego stanu, pytanie, zmiana stanu tury, usunięcie wpisu lub błąd wymuszają
odświeżenie bez czekania na timer. Kolejne ramki bez zmiany stanu połączenia
nie zlecają Reactowi ponownego renderowania tego stanu.

`OverviewThreads` zbiera zwykłe zmiany przez 200 ms od pierwszej zmiany.
Kolejne zdarzenia nie przesuwają terminu. Dla każdego ID lista dostaje ostatni
stan z tej partii. Przy pytaniu, prośbie o zgodę, nowym wyniku, zmianie stanu
przeczytania, archiwizacji lub usunięciu wątku telefon od razu odświeża listę
wraz z wcześniejszymi zmianami. Operacje użytkownika i scalanie snapshotów
uwzględniają dane oczekujące w kolejce. Po pierwszym zdarzeniu sam wzrost
numeru sekwencji nie przebudowuje listy. To samo dotyczy zużycia kontekstu
i szczegółów statusu. Otwarta rozmowa ma własny `WatchThread`.
Kontekst overview zachowuje poprzednią wartość, gdy gateway przysyła ponownie
te same dane projektów, workerów i komputerów lub zmienia się tylko czas
ostatniego kontaktu z komputerem albo z dostępnym lokalnym workerem.

Przejście między sekcjami Settings niczego nie pobiera ponownie. Udany zapis formularza
odczytuje ponownie tylko zasób tego formularza; projekty, workery i wątki przychodzą
strumieniem. Postęp przenoszenia to wyłącznie GetMoves co 2 s (bez PreviewMove i overview),
a po zakończeniu podgląd czyta się raz.
Formularz harmonogramu ma własny kalendarz, godzinę i gotowe częstotliwości oraz tryb cron.
Katalog stref IANA w `packages/ui/src/timezones.json` jest wspólny z web, bo Hermes nie
udostępnia `Intl.supportedValuesOf`. Wybór daty sprawdza też nieistniejące godziny przy zmianie czasu.
Podgląd wystąpień formatuje daty w wybranej strefie i podaje jej nazwę przy wynikach.
Zmiana wzorca lub strefy usuwa poprzedni podgląd; spóźniona odpowiedź go nie przywraca.
Wyszukiwanie Settings uwzględnia słowa kluczowe ustawień wewnątrz sekcji, m.in.
fonty, kontrast, strefy czasowe i nagłówki konektorów.
Katalog botów jest przypisany do parowania. Zmiana liczby nieprzeczytanych wiadomości
aktualizuje listę i odbiorców danego bota. Ekrany korzystające wyłącznie ze stanu połączenia
nie subskrybują katalogu.

Zmiana gatewaya/nazwy telefonu wymaga ponownego parowania. Boty mają
listę, czat ze streamem, wysyłanie/stop, karty pytań/zgód z odpowiedziami oraz sheet
szczegółów z włączaniem, pauzowaniem i usuwaniem rutyn oraz anulowaniem przypomnień.
W profilu przycisk **Edit bot** otwiera edytor z podglądem maskotki i nazwą.
Pole HEX pojawia się po wybraniu własnego koloru lub przy edycji bota z kolorem spoza palety.
U starszych botów z generowaną maskotką edytor podpowiada jej kolor i dostępny odpowiednik
kształtu. Jeśli dawnego kształtu brakuje w palecie, podgląd pokazuje Round.
Poniżej można rozwinąć ustawienia modelu i workera, instrukcje, uprawnienia, dozwolone akcje,
połączenia i zarządzanie botem. Link do reguły otwiera od razu **Allowed actions**
z wybraną regułą na początku listy.
Pod [listą rutyn](#panel-bota-i-historia-rutyn) można rozwinąć wyzwalacze i przypomnienia, jeśli bot je ma.
Przycisk **Create bot** obok wyszukiwarki otwiera formularz z maskotką nad polem nazwy.
Po zmianie kształtu obrys i oczy dużej maskotki przechodzą do nowego położenia w 400 ms.
Przy szybkim przełączaniu kolejne przejście zaczyna się od widocznego obrysu. Duża maskotka i wybrana miniatura
poruszają się w spoczynku. Ograniczenie ruchu lub wyłączenie animacji maskotek daje statyczny podgląd.
Opcja własnego koloru pokazuje pole HEX.
**More options** zawiera wybór workera, modelu i jego parametrów, dodatkowe instrukcje i uprawnienia.
Przycisk **Create** pozostaje pod przewijaną treścią również przy otwartej klawiaturze.
Tworzenie zachowuje `client_request_id` przy ponowieniu niepotwierdzonego zapisu.
Wspólna walidacja szkicu wykrywa powtórzone nazwy na tym samym komputerze i normalizuje
kolor #RGB do #RRGGBB. Gateway pozostaje źródłem walidacji. Nieudana odpowiedź ma Retry
dla ostatniego błędu oraz Change model or worker, otwierające ustawienia. Akcje wymagają live
i dostępnego domu bota; gateway ponownie sprawdza możliwość ponowienia.
Thread details → Manage connector access otwiera mobilne Settings → Connectors.
Tak jak w web, konta są przyznawane workerowi, a nie pojedynczemu wątkowi.
Parowanie i revocation wskazują Settings → Devices na dowolnym już sparowanym urządzeniu.
lista „Allowed actions” pokazuje czas i źródło reguły oraz „Remove rule”. „Always allow…”
na karcie przesyła identyfikator opcji wyliczonej w gatewayu. Automatyczna zgoda zostaje
jako „Allowed by rule: …”, z odnośnikiem do ustawień. „Threads started by this bot”
używa tych samych opcji co web; karty narzędzi takich wątków można rozstrzygać również
w czacie bota. Są też połączenia, archiwizacja i usuwanie bota. Pasek boczny, alerty,
ustawienia bota i dostęp konektorów korzystają z jednej listy botów parowania
(`state/bot-list.ts`): jedno żądanie naraz, potem wypychane `bot`/`bot_removed`; po każdym
`feeds` z `bots` lista czyta się raz. Starszy gateway nie wypycha botów: wtedy zapasowy odczyt co 15 s
na pierwszym planie oraz po powrocie na pierwszy plan i zmianie sieci. Alerty biorą za punkt odniesienia pierwszą
listę odczytaną po każdym połączeniu, więc nie odtwarzają historii.
Lista obejmuje przypinanie i sekcję Archived. Zwykła karta zgody na działanie bota
ma skrót do jego polityki. Karta uprawnienia wątku pokazuje szczegóły prośby
oraz **Allow once**, **Deny** i **Open thread**. Dla Agent Desktop można
jednorazowo zezwolić na czynność w tle na Macu lub sterowanie aplikacją
jako administrator na Windows. Nowe wątki mają oddzielny tryb uprawnień
również wtedy, gdy sam bot ma pełny dostęp.
Brak push i wysyłania offline; cache obejmuje wątki i rozmowy botów, zgodnie z opisem powyżej.

### Cel wątku

Gdy wątek obsługuje [cele](goals.md) i nie ma otwartego celu, w menu wątku
pojawia się **Set goal**. Polecenie otwiera formularz w arkuszu. W przypadku Codexa
można podać budżet tokenów.

Cel zajmuje pierwszy wiersz zasobnika. Ikona i tekst wskazują stan lub oczekiwanie
na potwierdzenie („Starting…”, „Pausing…”, „Resuming…”). Obok widać czas pracy,
jeśli jest znany. Na szerokim pasku to miejsce zajmuje początek treści. Pod
nagłówkiem widać do dwóch wierszy przyczyny blokady lub osiągnięcia limitu.
Błąd polecenia też widać na pasku. Podczas pisania przyczynę i błąd można
odczytać po rozwinięciu celu.

Dotknięcie nagłówka otwiera taki sam pływający panel jak przy liście zadań.
W oknach węższych niż 600 dp panel zostawia po 8 dp z obu stron bezpiecznego obszaru.
W szerszych oknach otwiera się przy nagłówku i ma do 360 dp szerokości.
Podgląd pozostawia klawiaturę otwartą i zachowuje kursor w polu wiadomości.
Panel pokazuje pełną treść, czas pracy, autora i ostatnią ocenę. Pod treścią
widać liczbę tur Codexa lub ocen Claude, zużycie tokenów i pasek wykorzystania
budżetu, gdy te dane są dostępne. Długą treść można przewijać nad przyciskami.
Pasek i panel korzystają z tych samych etykiet co web
(`@canopy/client-state/goal-display`) i wspólnych reguł akcji (`@canopy/domain/goals`).

Otwarty cel można wstrzymać lub wznowić z paska i w panelu. Formularz zastąpienia
celu i potwierdzenie usunięcia otwierają się w tym samym panelu. Przycisk ×
na pasku otwartego celu prowadzi od razu do potwierdzenia usunięcia.
Na wąskim pasku ta akcja pozostaje w panelu.
Po osiągnięciu celu panel służy do odczytu, a × na pasku ukrywa osiągnięty cel.
Urządzenie zapamiętuje ten wybór dla danego parowania. Kolejny cel pojawia się normalnie.
Wyczyszczony cel znika z zasobnika.

### Dostęp bota do pulpitu, przeglądarki i urządzenia

Karta zgody pokazuje komputer, zadanie i zakres dostępu. Każde narzędzie
wymaga osobnej zgody na danym komputerze.

- **Desktop access** pozwala botowi obsługiwać aplikacje na pulpicie.
  Bot może widzieć inne okna i korzystać z kont, na których jesteś zalogowany.
- **Agent Browser access** pozwala otwierać strony, czytać ich treść i wysyłać
  formularze w osobnej sesji przeglądarki.
- **Device access** dotyczy tylko urządzenia wskazanego na karcie. Bot widzi
  jego ekran i może sterować aplikacjami, również tymi z aktywnym logowaniem.
  Po zakończeniu odpowiedzi zwalnia urządzenie. Otwarte aplikacje mogą nadal działać.

**Deny** odrzuca prośbę. Przy bezpośrednim dostępie **Allow once** zezwala
botowi na korzystanie z danego narzędzia do końca bieżącej odpowiedzi.
Bot może wykonać kilka czynności. Na tym komputerze nie potrzebuje projektu,
osobnego modelu ani wątku. Bez zapisanej reguły pyta o dostęp także przy **Full access**.
Jeśli bot zleca zadanie w wątku, jednorazowa zgoda pozwala rozpocząć tylko to zadanie.
Karta nie oferuje edycji ani zmiany polityki zgód. W [Decisions](execution.md#kolejka-decyzji-właściciela)
można podjąć tylko jednorazową decyzję.

W prywatnym czacie **Always allow** wymaga dodatkowego potwierdzenia.
Zatwierdzasz bieżące zadanie i zapisujesz regułę dla tego bota, narzędzia
i komputera. Dla **Device access** reguła obejmuje tylko wybrane urządzenie.
Wątek nadal może pytać o poszczególne czynności.
Aby cofnąć zgodę na kolejne zadania, otwórz **Bot details → Edit bot → Allowed actions**
i wybierz **Remove rule** przy regule dla danego narzędzia i celu.
Po automatycznej zgodzie **Manage rule** w czacie otwiera tę regułę na początku listy.

### Logowanie bota z sejfu

W prywatnym czacie z lokalnym botem wybierz **Review access**. Sprawdź
adres HTTPS, cel zadania i workera bota. Zezwalaj na logowanie wyłącznie
na zaufanym workerze. Wybierz zapisany wpis i **Allow sign-in**
(`grant_login`) albo dodaj nowy przez **Save and allow sign-in**
(`save_login_grant`). Zwykłe zapisanie wpisu w **Manage vault** nie daje
botowi dostępu.

Bot może logować się w tej witrynie do zleconych zadań i korzystać z tej
samej sesji do jej wygaśnięcia lub cofnięcia dostępu. Model nie otrzymuje
nazwy użytkownika ani hasła. Właściciel rozwiązuje CAPTCHA, wykonuje drugi
krok uwierzytelniania i sam płaci.

W **Bot details → Manage vault** opcja **Revoke access** blokuje dalszy
dostęp przez Canopy, ale nie wylogowuje z konta w witrynie. Starsze zgody
bez przypisanego workera nie pozwalają na logowanie. Aby je włączyć, cofnij
starą zgodę i zatwierdź nową prośbę bota.

### Dane do rozliczeń i wysyłki

Na karcie **Billing** lub **Shipping** wybierz **Review access**. Sprawdź
bota, cel zadania, adres HTTPS, workera i nazwy pól. Wybierz wpis i **Allow
form filling** (`grant_profile`) albo utwórz nowy przez **Save and allow form
filling** (`save_profile_grant`). W drugim przypadku podaj tylko wymagane dane.
Nie wpisuj danych karty ani konta bankowego.

Zgoda pozwala botowi wypełniać wskazane pola w tej witrynie przez przeglądarkę
na zaufanym workerze. Właściciel sprawdza i wysyła formularz oraz sam płaci.
Zgoda obowiązuje do odwołania w **Bot details → Manage vault → Entries**.
Starsze zgody bez workera nie pozwalają wypełniać formularzy. Cofnij taką
zgodę i zatwierdź nową prośbę, aby zezwolić na wypełnianie pól.

### Historia użycia sejfu

W **Bot details → Manage vault → History** właściciel widzi historię lokalnego
sejfu. **This bot only** ogranicza ją do bota z otwartej rozmowy.
Wyszukiwarka filtruje wczytane zdarzenia m.in. po nazwie bota, witrynie,
celu i identyfikatorze zadania. **Load older activity** pobiera następną
stronę z `GetPersonalVault` i zachowuje filtry. Odświeżenie wraca do
najnowszych zdarzeń.

Wpis pokazuje czas, czynność, wynik i dostępne szczegóły zadania, w tym
nazwy pól bez ich wartości. **Sent to browser** oznacza przekazanie danych
do przeglądarki. Nie potwierdza logowania, wysłania formularza ani zapłaty.

### Podłączanie konta w czacie bota

Gdy bot przygotuje [konektor](connectors.md) wymagający logowania, gateway
przesyła w zdarzeniu `BotMessage.connector_setup_account_id`. Telefon pokazuje
kartę poza zwijanymi grupami zdarzeń. Zwykła wiadomość nie otwiera formularza.
Karta pobiera typ, nazwę, pełny adres serwera i stan konta z `ListConnectors`
dla tego bota. W rozmowie z botem z połączonego komputera kieruje właściciela
na komputer bota. Nie wyszukuje wtedy konta na sparowanym gatewayu.

Arkusz powtarza adres serwera i ostrzega, gdy inne boty lub wątki też mają
dostęp. Można w nim podać poświadczenia wyłącznie dla wybranego konta, bez
zmiany adresu, metody logowania ani uprawnień. Telefon sprawdza aktualny dostęp
bota i rewizję konta przed wysłaniem danych. Gdy trzeba zarejestrować aplikację
OAuth, formularz informuje, że będą z niej korzystać wszystkie konta tego typu.

- **Sign in** otwiera formularz [OAuth](connectors.md#oauth). Po zatwierdzeniu
  w przeglądarce wklej kod lub adres powrotu do tego samego formularza
  i wybierz **Complete sign-in**.
- **Add token** otwiera maskowane pola tokenu i opcjonalnych nagłówków.
  Po zapisie telefon wywołuje `TestConnector` i odświeża listę kont bota także
  po błędzie. Gdy serwer odrzuci poświadczenia, karta pokazuje błąd i pozwala
  ponownie wybrać **Add token**.

Po podłączeniu karta pokazuje **Connected**. Poświadczenia i kod powrotu
trafiają bezpośrednio do gatewaya. Aplikacja nie wysyła wiadomości do bota.

Jeśli bot nie może wznowić sesji po zapisaniu decyzji, wyślij nową wiadomość,
aby kontynuować na podstawie historii czatu. Nie musisz ponownie wypełniać
karty. Tak jak [web i Desktop](ui-api.md#łączenie-konta-z-rozmowy-z-botem),
telefon rozpoznaje też starsze wpisy tego błędu i ukrywa **Retry** oraz
**Change model or worker**.

### Wklejanie i upuszczanie

Menu załączników otwiera się w oknie kompozytora. Nakładka śledzi położenie
przycisku oraz klawiatury, a jej rozmiar dopasowuje się do dostępnych opcji.
Dotknięcie Photos lub Files uruchamia systemowy wybór i zwija menu. W wątku
Mention wstawia znak `#` w miejscu kursora i otwiera podpowiedzi.
Przycisk załączników jest zablokowany do zakończenia wyboru lub wklejania.
Anulowanie odblokowuje go bez komunikatu. Po błędzie można zamknąć komunikat i ponowić akcję. Photos and videos używa systemowego
wyboru obrazów i filmów bez wcześniejszego żądania pełnego dostępu do biblioteki; brak takiej
zgody nie blokuje wyboru. Kompozytor nie ma akcji robienia zdjęcia kamerą.

Oba kompozytory utrzymują poziomo przewijany pasek wszystkich plików do wysłania lub usunięcia,
także po zakończeniu uploadu. Obrazy mają lokalne miniatury 56 × 56 dp, filmy kafelek z ikoną
odtwarzania i czasem, jeśli picker go poda. Kompozytor nie pobiera przesłanego filmu
w celu utworzenia okładki. Rodzaj `video` w szkicu opisuje wybór
pickera; upload nadal przesyła nazwę i bajty, a gateway niezależnie rozpoznaje
kontener i zapisuje `kind = video`. Wysłane filmy mają [okładkę](#filmy-agenta),
ikonę i znany czas. Film dekoduje natywny `expo-video`, a Canopy
rysuje nakładkę odtwarzania. Start wymaga Play video, dźwięk jest początkowo wyciszony,
a głośność reguluje się przyciskami urządzenia. Dotknięcie lub przeciągnięcie suwaka
zmienia pozycję. Podczas odtwarzania nakładka znika po 2,5 sekundy bez interakcji
i wraca po dotknięciu filmu. Z aktywnym czytnikiem ekranu kontrolki pozostają widoczne.
Przycisk napisów pojawia się tylko dla filmu z osadzoną ścieżką napisów.
Pełny ekran powiększa film do obszaru pod nagłówkiem w tej samej przeglądarce,
z zachowaniem kontrolek, pozycji odtwarzania i bezpiecznych krawędzi ekranu.
Przeglądarka obsługuje układ pionowy i poziomy zgodnie z ustawieniem urządzenia.
Systemowy powrót na Androidzie z pełnego ekranu przywraca widok z metadanymi.
Zamknięcie, utrata focusu trasy lub przejście aplikacji w tło zatrzymuje film.
Wejście przeglądarki i znikanie kontrolek uwzględniają systemowe ograniczenie ruchu.
Share video (iOS) lub Save video (Android) pobiera oryginał dopiero po wybraniu akcji.

W wątku **Files** pozwala wybrać także nagrania dźwiękowe i filmy. Załącznik audio
zachowuje rodzaj `file`. Aplikacja rozpoznaje nagranie po MIME lub rozszerzeniu.
Dotknięcie **Play audio** przy wiadomości lub nazwy nagrania w tekście uruchamia
odtwarzanie z dźwiękiem w tej samej wiadomości. W szkicu dotknięcie przesłanego
pliku otwiera osobny podgląd. Samo przewijanie rozmowy nie uruchamia odtwarzacza
ani WebView. Wybranie kolejnego nagrania w rozmowie, zamknięcie odtwarzacza,
opuszczenie ekranu lub przejście aplikacji w tło zwalnia strumień w wiadomości.
Dostępność kodeków zależy od urządzenia. Jeśli odtwarzanie się nie uda, można
spróbować ponownie, udostępnić plik na iOS lub zapisać go na Androidzie.
Audio używa tego samego strumienia co filmy.

Dla plików do 16 MiB o znanej długości do 10 minut odtwarzacz pokazuje przebieg
nagrania. Dotknięcie lub przeciągnięcie palcem po wykresie wybiera czas,
a puszczenie przesuwa odtwarzanie. Czytnik ekranu udostępnia regulację **Seek**
co pięć sekund. Czas, pauza i wyciszenie pozostają widoczne.

Metro kompiluje lokalny skrypt wykresu razem z analizą `@canopy/ui/audio-analysis`.
Izolowany WebView uruchamia tylko skrypt o zgodnym skrócie CSP. Kolejne porcje
po 128 KiB pobiera aplikacja przez przypięty `getAttachment` dla otwartego
załącznika. WebView potwierdza odbiór porcji. Nie dostaje identyfikatora,
adresu strumienia ani poświadczeń i nie ma dostępu do sieci. Dekodowanie
w `OfflineAudioContext` (16 kHz) służy wyłącznie do obliczeń. Po przekazaniu
do 2048 wartości szczytowych aplikacja zwalnia WebView i rysuje przebieg w SVG.
Zamknięcie odtwarzacza anuluje transfer. Przy braku WebView, nieobsługiwanym kodeku,
przekroczeniu limitu lub błędzie analizy pozostają natywne kontrolki
i odtwarzanie strumieniowe.

Natywny player nie dostaje tokenu urządzenia ani adresu gatewaya: lokalny moduł
`canopy-media-stream` wiąże efemeryczny listener wyłącznie z `127.0.0.1` i losową
ścieżką dostępu na czas generowania okładki lub otwarcia odtwarzacza, do 15 minut bezczynności.
Każdy GET/HEAD i seek przechodzi przez istniejący przypięty transport `getAttachment`,
z zachowaniem owner scope i routingu linked computers. Odczyty odtwarzacza mają po 256 KiB,
backpressure i anulowanie przy zamknięciu; maksymalnie cztery połączenia.
Bridge nie loguje URL ani danych uwierzytelnienia. Android dopuszcza HTTP wyłącznie
dla loopback; istniejący jawny `CANOPY_DEV_HTTP` nadal dotyczy buildów deweloperskich.
Dodanie playera i bridge zmienia fingerprint oraz runtime (`policy: fingerprint`),
więc wymaga nowego buildu natywnego. Nie wolno dostarczać tej zmiany przez OTA
do poprzednich binarek. Starszy komputer bez odczytów zakresowych wymaga aktualizacji
albo eksportu filmu do innej aplikacji.
Pozostałe pliki pokazują ikonę formatu (PDF, archiwum, kod, tekst, arkusz, audio lub plik),
nazwę i rozmiar. Format wynika z MIME i rozszerzenia. Wysokość wiersza jest stała, nazwy
skracają się z zachowaniem końcówki, a przycisk usuwania ma cel 32 × 56 dp i usuwa też
plakietkę w tekście. Upload nakłada spinner, błąd dodaje obramowanie i powód; `pop` oraz
`layout` korzystają ze wspólnych tokenów i respektują ograniczenie ruchu. Pasek nie zmienia
zasad klawiatury ani gradientu 16–32 dp. Tapnięcie miniatury obrazu otwiera tę samą
pełnoekranową przeglądarkę co obraz w transkrypcie, także przed zakończeniem uploadu.

URI obrazu z pickera lub data URI ze schowka zostaje w drafcie także po uploadzie.
Kopie obrazów z natywnego wklejania i upuszczania są zwalniane przy usunięciu, wysłaniu
lub zamknięciu draftu, a pozostałe kopie intake po odczycie. Nie zmienia to natywnych
modułów ani konfiguracji runtime; zmiana może trafić przez OTA.

Wklejanie i upuszczanie plików (`features/attachments/FileIntake.tsx`, lokalny moduł Expo
`modules/canopy-file-intake`) idzie tą samą drogą co wybór: `UploadAttachment` z limitami gatewaya.
Menu spinacza pokazuje „Paste image”, gdy schowek ma obraz. `expo-clipboard` `hasImageAsync`
sprawdza tylko typ zawartości, bez odczytu, więc iOS nie pyta o zgodę. Obraz czyta dopiero wybór
„Paste image” (`getImageAsync`, PNG); iOS może wtedy pokazać systemowe pytanie o wklejenie.
Aplikacja nigdy nie czyta schowka bez akcji użytkownika.

`CanopyPasteView` otacza kompozytor i podpina się do pola tekstowego w środku.
- **Android:** `ViewCompat.setOnReceiveContentListener` na `ReactEditText` (`AppCompatEditText`).
  Systemowe Paste (React Native zamienia je na „paste as plain text”), obrazek z klawiatury
  (commitContent, np. pasek schowka Gboard) i upuszczenie na pole dają elementy z URI. Moduł kopiuje
  je do `cacheDir/canopy-intake`, a tekst wkleja się jak dotąd. Uprawnieniem klawiatury do URI
  zarządza system. Moduł utrzymuje silną referencję do odebranej zawartości do końca asynchronicznego
  kopiowania, aby system nie zwolnił dostępu do URI przed odczytem.
  Przed odczytem MIME, metadanych i treści moduł dopuszcza wyłącznie URI `content`
  z jawnym grantem odczytu. Sprawdza wszystkie nazwy dostawców pakietów działających
  pod UID Canopy, w tym aliasy i nazwy poprzedzone identyfikatorem profilu Androida.
  Referencje do tych dostawców oraz URI `file` są pomijane. Pliki innych aplikacji
  przekazane z grantem mogą pochodzić także z nieeksportowanego `FileProvider`.
- **iOS:** `RCTUITextView`/`RCTUITextField` wklejają tylko tekst, więc moduł podmienia
  `canPerformAction:withSender:` i `paste:` na ich klasach. Zmiana działa tylko dla pól
  zarejestrowanych przez `CanopyPasteView`. Gdy schowek ma pliki lub obrazy (sprawdzane po typach,
  bez odczytu), menu pola pokazuje Paste. Wklejenie bez tekstu czyta `itemProviders` i kopiuje pliki
  do `tmp/canopy-intake`. To systemowe Paste użytkownika, więc iOS nie pyta o zgodę. Wklejenie
  z tekstem (np. tekst z obrazem z Safari) zostaje zwykłym wklejeniem tekstu.

Upuszczanie z innych aplikacji działa na dużych ekranach: iPad, Android w podzielonym ekranie,
składane telefony po rozłożeniu, DeX. Ekran wątku i nowego wątku otacza `CanopyDropView`, a gdy
pliki wiszą nad nim, nakładka jak w web pokazuje przerywaną ramkę i „Drop files to attach”.
Nakładka zajmuje miejsce tylko absolutnie, pojawia się z `rise`, a etykieta z `pop`. Nie ma tu
rozmycia tła, więc kolor płótna przesłania wątek. Przy ograniczonym ruchu zostaje samo przenikanie.
- **iOS:** `UIDropInteraction`. Pliki ładuje `loadFileRepresentation`. Przeciągnięcia zaczęte
  w aplikacji (`localDragSession`) i sam tekst lub link nie są plikami.
- **Android:** `OnDragListener`. Uprawnienie do URI daje `requestDragAndDropPermissions` tylko
  dla upuszczonych elementów i jest zwalniane po skopiowaniu. Upuszczenie na samo pole tekstowe
  obsługuje `CanopyPasteView`: plakietki trafiają w miejsce kursora. Androidowy `ExpoView`
  dziedziczy po `LinearLayout`, dlatego zawartość i nakładka mają jeden niezwijany kontener
  React Native; to on układa nakładkę absolutnie nad treścią.

Wyłączony kompozytor (komputer poza siecią, zablokowany wątek) odrzuca upuszczenie
(`enabled` widoku). Widok zostaje ten sam, więc wyłączenie nie montuje ekranu od nowa.

Plik większy niż `maxFileBytes` z GetSettings nie jest kopiowany: chip mówi, dlaczego nie został
dodany. Kopia jest usuwana po odczycie do wysłania, a folder czyści się przy starcie modułu. Klient
dev zbudowany bez modułu działa dalej, tylko bez natywnego wklejania (`requireOptionalNativeModule`).

## Ruch

Przejścia stanu UI idą przez warstwę `src/ui/motion.ts` (tokeny, presety, `useReducedMotion`,
`useTween`) i `src/ui/MotionViews.tsx` (`Expand`, `Swap`, `Chevron`, `useArrivals`, `GlidingCell`,
`usePressScale`). Czasy, odległości, skale i krzywe pochodzą z `motion` w `@canopy/ui`, tych samych
co tokeny CSS web (`routes/layout.css`): otwarcie `fast` (250 ms), zamknięcie `quick` (150 ms), panele
`slow` / `medium` (400 / 350 ms), arkusze `sheetSpring` opisany wyżej, `smoothOut` dla powierzchni, pozycji i rozmiaru, `inOut`
dla tekstu i odsłonięcia szkieletu. Bez liczb ad hoc w komponentach. React Native nie ma `filter: blur`,
więc przejścia web z rozmyciem są tu bez niego.

Fold pracy i grupy narzędzi korzystają z `features/timeline/TimelineDisclosure`: leniwy
montaż, zachowanie treści po zamknięciu, naturalna wysokość po otwarciu oraz przejście
wysokości na UI przez `fast` / `smoothOut` (250 ms w obie strony). Ograniczenie ruchu
pomija przejście. Na iOS natywny scroll view ustawia offset względem dotkniętego
nagłówka podczas zatwierdzania układu. Android mierzy nagłówek względem rzeczywistej
komórki na UI i ustawia bezwzględny offset, niezależny od opóźnienia checkpointu
przewijania Fabric.
Dotyczy to także ostatniej tury; szczegóły i granice
zakresu przewijania opisuje [timeline-folding.md](timeline-folding.md).

Presety (`useMotion()`): `rise` (nowy wiersz, tylko przezroczystość), `pop` (coś dodanego, rośnie
od `scale.medium`), `toast` (komunikat: wjeżdża o `distance.medium`, `slow` / `medium`), `swap`
(zmieniony tekst wchodzi o `distance.micro`), `reveal` (treść w miejscu szkieletu), `layout`
(sąsiednie wiersze przesuwają się na nowe miejsce). Animacje biegną na wątku UI (Reanimated).

Tekst trwającej pracy (`src/ui/LiveText.tsx`: nagłówki pracy, grupy narzędzi, rozumowanie i status
bota) ma ten sam shimmer co web: jaśniejszy pas na przygaszonym tekście, liniowy cykl 2000 ms
z `motion.shimmer`, tło o szerokości 200% i punkty gradientu 40/50/60%. Pas przesuwa się
w prawo i znika poza tekstem przed kolejnym przebiegiem. Przycięte kopie tekstu z różną
przezroczystością zmiękczają krawędzie bez dodatkowego modułu natywnego. Przesunięcia kopii
i okien biegną na wątku UI; tylko tekst bazowy zajmuje miejsce i jest dostępny dla czytnika.
Ograniczenie ruchu usuwa pas i zatrzymuje animację, pozostawiając statyczny tekst.

Ograniczenie ruchu w systemie: nic nie jedzie ani nie skaluje automatycznie. Arkusze zmieniają
położenie natychmiast, a przeciąganie pozostaje dostępne. Wiersze i komunikaty tylko
się rozjaśniają; zmiana tekstu, przesunięcia (pigułka, przełącznik, panel boczny), układ listy
i odsłonięcie szkieletu są natychmiastowe. `useReducedMotion` ma jedną subskrypcję na aplikację
i do pierwszej odpowiedzi systemu bierze wartość, którą Reanimated odczytał przy starcie.

Pierwsze renderowanie ekranu, arkusza i nakładki nie animuje wierszy ani komunikatów
(`LayoutAnimationConfig skipEntering skipExiting` w `screenLayout` Stacka, `Overlay` i `Sheet`);
animują się dopiero późniejsze zmiany. Listy wirtualne (`useArrivals`) animują tylko wiersze, które
naprawdę doszły; wiersz zamontowany ponownie przy przewijaniu pojawia się od razu. Oś czasu wątku
oraz czat bota używają trybu `newestFirst`: animują nowe klucze przed pierwszym
znanym wierszem, a doczytane starsze strony na drugim końcu listy pokazują od razu.
Zastąpienie całego okna bez wspólnych kluczy również nie animuje historii. Nowe komórki
tur tylko się rozjaśniają, jak `t-rise` w web. Wysokość przy ręcznym przełączeniu zmienia
`TimelineDisclosure` wewnątrz komórki z kotwicą foldu (`feed-anchor.tsx`).

Na szerokim oknie Reanimated przesuwa obie kolumny jednym `translateX` i zmienia
przezroczystość sidebara. Zewnętrzny widok przycina rozmowę do krawędzi okna.
Jej szerokość zależy od tego, czy panel jest całkowicie otwarty.
Przejścia układu (`layout`) mają tylko krótkie listy i wiersze listy wątków; wiersze list wirtualnych
nie mają animacji wyjścia, bo wirtualizacja też je odmontowuje.
Przełączenie Working lub Snoozed od razu aktualizuje układ wirtualnej listy, a chevron
obraca się na wątku UI. Wątki boczne i Previous agents montują treść w naturalnym
rozmiarze i przy ręcznym otwarciu rozjaśniają ją przez `quick` (150 ms). Przy ograniczeniu
ruchu sekcje przełączają się od razu.

## Markdown

Wiadomości agentów, botów i ludzi renderuje `src/ui/markdown/` natywnymi widokami, bez HTML i WebView.
Drzewo tokenów, matematykę (`$…$`, `$$…$$`), bezpieczne linki (`safeHref`: tylko http, https, mailto)
i znaczniki elementów wstawianych w tekst (plakietki wzmianek) dzieli z web `@canopy/domain/markdown`.
Obrazy nie są pobierane (link do nich), surowy HTML jest tekstem, matematyka pokazuje źródło TeX.
Bloki `diff` / `patch` korzystają ze wspólnego widoku diffu. Pozostały kod jest monospace
bez kolorowania składni: mobilny workspace nie ma silnika highlightera używanego przez web.
Tabele nie mają układu tabeli w React Native: szerokości kolumn liczy się z długości tekstu, długie
komórki się zawijają, a szeroka tabela przewija się w poziomie. Nagłówki i treść mają te same
granice szerokości: 72–224 dp plus padding; również długi nagłówek się zawija. Tabela zachowuje
naturalną wysokość, więc ruch pionowy przejmuje odwrócona lista osi czasu, także dla tabel
wyższych niż ekran.

Tabele, niełamany kod, matematyka blokowa i diffy współdzielą `ui/HorizontalScroll`:
`ScrollView` z zainstalowanego Gesture Handler z `nestedScrollEnabled` na Androidzie,
blokadą kierunku na iOS i poziomym wskaźnikiem przewijania. Lokalny `GestureHandlerRootView`
obejmuje też użycie w osobnym oknie modala Androida. Delikatny cień prawej krawędzi wskazuje
ukrytą treść i znika na końcu; offset i przezroczystość aktualizuje Reanimated na UI,
bez callbacków JS w każdej klatce. Pomiary układu zmieniają się tylko przy zmianie rozmiarów.
Stack obszaru głównego jawnie ustawia `fullScreenGestureEnabled: false`: domyślne zachowanie
`react-native-screens` na iOS 26 dopuszcza swipe-back z całego ekranu, który może konkurować
z treścią poziomą. Gest powrotu od lewej krawędzi pozostaje aktywny. Sidebar na szerokim oknie
otwiera przycisk, bez pełnoekranowego gestu; swipe archiwizacji jest tylko na jego wierszach.

Poziomy `ScrollView` w dymku zawsze dostaje `flexGrow: 0`. Domyślne `flexGrow: 1` w kontenerze
dopasowanym do treści (`alignItems: "flex-start"`, jak dymek czatu) daje mu na iOS i Androidzie
niekończącą się wysokość: blok kodu był wysokim pustym prostokątem.

## Sprawdzanie aplikacji

Zakładki plików workspace'u używają natywnej wirtualnej listy linii i ról składni
otrzymanych przez bounded `GetThreadFileHighlight`, bez parsera w runtime telefonu.
Natywne pole edycji pozostaje bez kolorów; jawne `Preview changes` koloruje szkic,
`Keep editing` wraca do pisania. Tło anuluje żądania kolorowania. Tokeny mają osobny
LRU 2 MiB, związany z klientem parowania; treść i szkic pozostają tylko w pamięci.
Szczegóły limitów oraz fallbacków: [UI API](ui-api.md#pliki-wątku).

Przy `INSTALL_FAILED_INSUFFICIENT_STORAGE` na AVD użyj
`bunx expo run:android --active-arch-only` lub zwiększ dysk emulatora.
Na iOS Simulator zachowaj standardowe podpisywanie debug: wyłączenie go przez
`CODE_SIGNING_ALLOWED=NO` może uniemożliwić dostęp do Keychain/SecureStore.
Emulator nie zastępuje kontroli kamery/QR, rzeczywistej klawiatury i odzyskiwania
połączenia po przejściu w tło na fizycznym telefonie.

Pełną bramkę repozytorium wykonuje GitHub CI. Dobierz lokalne kontrole do zmiany
według [AGENTS.md](../AGENTS.md#testing-policy). Wspólne zachowanie UI sprawdź
na jednej platformie. Drugą uwzględnij, jeśli ma odrębną ścieżkę, na którą może
wpłynąć zmiana. Zależności instaluj tylko, gdy ich brakuje lub zmieniły się
manifesty albo lockfile.

W `apps/mobile` wybierz polecenie do badanego przypadku. Lint służy sprawdzeniu
kodu, Expo Doctor diagnozie zależności lub SDK, prebuild sprawdzeniu generowania
projektu natywnego, a eksport weryfikacji bundla na objętej zmianą platformie.
Przy kontroli generowania jednego projektu dodaj do `prebuild` opcję
`--platform ios` albo `--platform android`.

```bash
bun run lint
bunx expo-doctor
bunx expo prebuild --clean --no-install
bunx expo export --platform android --output-dir dist/android
bunx expo export --platform ios --output-dir dist/ios
```

`prebuild --no-install` sprawdza generowanie projektów na Linuxie; nie kompiluje
Gradle/Xcode ani nie wykonuje CocoaPods. `export` buduje JS/assets do bytecode Hermes,
nie APK/IPA. `tests/integration/mobile-devices.test.ts` sprawdza jednorazową i współbieżną
wymianę, expiry/revoke/reuse, owner/hash metadata, aktywne streamy po revoke, self-unpair,
administrację właściciela i izolację kont, zachowanie service tokenu, limit prób i natywny moduł klienta
z prawdziwym HTTP/1.1 GetOverview + WatchThread oraz snapshot WatchOverview przez HTTP/2
z weryfikacją przypiętego certyfikatu. Test transportu Node nie potwierdza działania streamów
w natywnym kliencie Android. Używa osobnego pliku SQLite.
`tests/integration/mobile-questions.test.ts` używa tego samego przypiętego klienta przez
Network access: trzy źródła pytań, wybory i własny tekst, pominięcia, odrzucenie, expiry,
izolacja właściciela/tokenów, pytanie subagenta oraz odpowiedzi po restarcie gatewaya
z ponownym zgłoszeniem nadal działających tur workera.

`mobile-route-policy.test.ts` sprawdza bez sieci brak wygaśnięcia trasy, przejście po błędzie,
reset używany przez zmianę sieci/powrót z tła/reconnect, odporność na spóźnione odpowiedzi,
zmiany ogłoszeń i filtrowanie starszych adresów `.0`.
`mobile-routes.test.ts` sprawdza współdzielenie wyścigu i wybranej trasy przed nagłówkami RPC,
preferencję IP tailnetu przy błędzie MagicDNS, odmowę i niezgodny pin, anulowanie/reset w trakcie
probe, wspólne okno czarnych dziur oraz brak replay także po błędzie treści odpowiedzi.
Żywy strumień przez przypięty TLS utrzymuje trasę po upływie dawnego okna 30 s, także gdy ogłoszenie
dodaje nieosiągalny adres; kolejne RPC nie uruchamiają probe i nie resetują transportu.
`mobile-route-recovery.test.ts` używa prawdziwego przypiętego TLS i proxy opóźniającego pierwszy
pakiet odpowiedzi o 3,5 s na każdym połączeniu; równolegle jedna nazwa nie rozwiązuje się, a inna
trasa nie odpowiada na TLS. `network-liveness.test.ts` sprawdza wolne pongi, usunięcie martwej
sesji i logi bez pinu. Timingi testów liveness są skrócone; test klienta TS nie zastępuje QA radia
ani natywnego transportu na fizycznych telefonach.

Czat bota używa wspólnego edytora wzmianek: `@` proponuje inne aktywne boty tego samego
komputera oraz połączone konta udostępnione botowi. Katalog kont jest lokalny, zgodnie z web;
gateway ponownie sprawdza wzmianki, granty i zasady zatwierdzania. Przytrzymanie wiadomości
otwiera Reply/Copy. Odpowiedź dodaje cytat do szkicu, z komentarzem i usuwaniem;
można wysłać same cytaty. Ponowienie zachowuje identyfikator dostarczenia tylko dla
niezmienionego tekstu, wzmianek, cytatów i obrazów. Podpowiedzi nie zmieniają wysokości edytora.
Wątki i boty współdzielą dwuwierszowe podglądy cytatów nad odpowiedzią.
Zakresy są wysyłane i zapisywane razem z tekstem. Konwersja Markdown na tekst cytatu jest wspólna
w `domain/markdown`. Menu Reply/Copy używa `TextActions`, a kopiowanie w menu
i przeglądarkach korzysta z tego samego `useCopyText`, z potwierdzeniem dostępności
i komunikatem ponowienia po błędzie. Długie przytrzymanie treści bota nie konkuruje
z natywnym zaznaczaniem tekstu kodu ani diffu; pełne przeglądarki zachowują zaznaczanie.

Szkic bota jest trwały w bazie gatewaya przez `GetBotDraft` / `SaveBotDraft`,
z kontrolą rewizji. Tekst, strukturalne wzmianki, cytaty i pliki wracają po nawigacji;
trwające uploady zachowuje stan powiązany z klientem i botem. Przyjęcie wiadomości
czyści tylko jej rewizję. Po błędzie szkic pozostaje w edytorze. Po powrocie
aplikacji na pierwszy plan, wznowieniu połączenia lub pojawieniu się nowej wiadomości właściciela
aktywny czat odświeża szkic. Jeśli w pustym polu powstała nowa wiadomość,
a na serwerze po wysyłce pozostał pusty szkic, klient sam ponawia zapis.
**Retry** ponawia odczyt lub zapis bez usuwania zmian. **Load saved draft**
pojawia się przy konflikcie wersji i pozwala wczytać szkic po skopiowaniu
lokalnych zmian. Kompozytor przyjmuje
wszystkie typy plików obsługiwane przez wątki przez istniejące wklejanie,
wybór zdjęć lub plików i upuszczanie.
Korzysta ze wspólnych limitów, miniaturek i przeglądarek załączników; nie zmienia
modułów natywnych, konfiguracji ani zależności aplikacji.

`In-app notifications` obejmuje inne wątki i czaty botów na tym urządzeniu. Alerty botów
korzystają ze wspólnych z web reguł świeżości wiadomości, pytań i zatwierdzeń. Pierwszy odczyt,
wznowienie po uśpieniu i odczyt po błędzie tworzą cichą bazę. Boty zarchiwizowane, przeczytane
wiadomości i aktualnie otwarty czat nie pokazują alertu. Ustawienie dotyczy alertów
w otwartej aplikacji. Baner u góry ekranu podąża za palcem przy przesuwaniu w górę.
Krótki, powolny ruch lub anulowany gest przywraca baner na miejsce. Dłuższy ruch
albo szybkie przesunięcie w górę zamyka baner.
Dotknięcie otwiera wątek lub czat. Czytnik ekranu udostępnia akcję **Dismiss notification**.
Osobne ustawienie **System notifications** korzysta z natywnej obsługi systemowej w tle.
Wątki w **Snoozed** i ich wątki boczne nie pokazują powiadomień w aplikacji.
Ręczne i automatyczne wybudzenie pomija alerty z okresu uśpienia. Datę i godzinę
wybiera się w tym samym selektorze kalendarza co przy harmonogramach.

Workspace obserwuje widoczny zakres przez `WatchThreadFiles` przez Connect,
współdzieląc stream drzewa i aktywnego pliku. `useAppActive` anuluje stream,
odczyty drzewa i timer ponowienia w tle lub po zakryciu ekranu. Powrót rewaliduje
aktywny plik i rozwinięte katalogi, bez pełnego drzewa i replay zapisów.
Zewnętrzna zmiana zachowuje dirty i udostępnia `Compare changes`, `Copy changes`
oraz potwierdzane `Discard and reload`. Porównanie obu wersji używa tej samej
wirtualnej listy wierszy; edycja nadal jest natywna, bez live highlighting.

## Galerie obrazów agenta

Miniatura zachowuje URI i zamontowany natywny Image po wyjściu poza viewport.
Zmiana widoczności zatrzymuje tylko niedokończony odczyt. Ponowny montaż korzysta
synchronicznie z pamięciowego indeksu istniejącego cache załączników, dzięki czemu
natywny cache bitmap może użyć tego samego pliku bez pustej klatki. Indeks podlega
tym samym limitom LRU i czyszczeniu przy unpair; nie utrzymujemy bitmap dla całej
historii ani nie wyłączamy wirtualizacji odległych tur.

Item `image_gallery` pojawia się pod odpowiedzią po zakończeniu swojej tury,
także po przerwaniu, błędzie lub anulowaniu, i pozostaje widoczny po zwinięciu
aktywności. Podczas aktywnej tury nie zajmuje miejsca ani nie pobiera miniatur;
trwała kopia jest zapisana już przy publikacji. Galerie wcześniejszych tur
pozostają widoczne, gdy agent pracuje dalej. Interaktywne visuals są dostępne
w trakcie pracy. Dwie kolumny mieszczą początkowo sześć obrazów; „Show all N”
rozwija pozostałe. Ramki 16:9 i zarezerwowane miejsce podpisu utrzymują układ.
Istniejący viewport włącza miniatury tylko w widocznym obszarze, a prywatny cache
załączników i anulowanie odczytów obowiązują także dla zdalnych identyfikatorów.

Pełny obraz pobieramy dopiero po dotknięciu. Viewer używa istniejącego powiększania,
zamknięcia i eksportu (Save image/Share image); dodaje opis, licznik, poprzedni/następny
oraz Before/After dla pary. Długie opisy przewijają się w ograniczonej części ekranu.
Alt trafia do czytnika, stan pary ma etykietę i wybrane taby, a kontrolki respektują
tokeny ruchu i ustawienie reduced motion. Nie dodajemy modułów ani zmian natywnych;
fingerprint pozostaje granicą zgodności, a eksport JS nie zastępuje odbioru na urządzeniu.

Obrazy Markdown w odpowiedzi agenta otwierają ten sam viewer. Klient używa
manifestu zapisanego przez gateway, nie lokalnej ścieżki workera. Stała ramka
zachowuje wysokość podczas importu i dekodowania. Niezapisany obraz pozostaje
linkiem do pliku, a zdalny obraz linkiem zewnętrznym bez automatycznego pobierania.

## Oś czasu Creative

Po udanym [`show_timeline`](agent-bus.md#oś-czasu-show_timeline) wybierz
**Open timeline** przy wywołaniu albo w menu wątku. Menu otwiera ostatnie
wskazanie z wczytanej historii. Aplikacja pomija wycofane i odziedziczone tury.
W **Files** lub po otwarciu linku do pliku `*.creative.json` ta sama akcja
pojawia się nad treścią manifestu. Zapisz lokalne zmiany przed otwarciem.

[Podgląd](../apps/mobile/src/features/creative/CreativeViewer.tsx) otwiera się
na pełnym ekranie. Po obrocie telefonu, jeśli jest miejsce, odtwarzacz i oś
są obok siebie. Film czeka na uruchomienie. **Follow agent** jest domyślnie
wyłączone. Po włączeniu przechodzi do najnowszego wskazania agenta i reaguje
na kolejne. Samo otwarcie rozmowy nie pobiera materiałów ani nie uruchamia
kodu projektu. Kroki zaznaczania, porównywania i cytowania opisuje
[przewodnik Creative](creative.md#telefon).

Gdy jest miejsce na regulację, [uchwyt między panelami](../apps/mobile/src/features/creative/PreviewSplit.tsx)
pozwala oddać więcej miejsca osi lub filmowi. Prowadnica przesuwa się pod
palcem, a układ zmienia się po zwolnieniu uchwytu. Dwukrotne stuknięcie
przywraca domyślne proporcje. Podgląd pamięta osobno podział w pionie
i w poziomie przy porównywaniu wersji.

**Jump to source** otwiera zapisaną wersję z cytatu. Jeśli cytat zachował
początkowy opis klatek, telefon przechodzi do wskazanego miejsca.
Ścieżka i wersja pochodzą z metadanych źródła. Edycja tekstu cytatu
nie zmienia pliku, do którego prowadzi.

Telefon czyta pliki przez `ReadThreadFile` i przypięty transport Connect,
również przez połączony komputer. [Odtwarzacz](../apps/mobile/src/features/creative/video.ts)
sprawdza nagłówek filmu i weryfikuje rewizję transferu przy każdym zakresie,
także po przewinięciu na początek. Natywny `CanopyMediaStream` przekazuje
dane do `expo-video` przez lokalne gniazdo bez ujawniania adresu gatewaya
ani kluczy urządzenia. Zamknięcie podglądu przerywa odczyty.

Plik warstw jest strumieniem JSONL. Telefon zachowuje w pamięci warstwy
przecinające render i tworzy widoki tylko dla okolicy widocznych wierszy.
Przy dużych listach dzieli obszar przewijania na strony, żeby zachować
precyzję położenia. Strzałka obok nazwy zwija lub rozwija grupę.
**Go to layer** korzysta z numeracji sprzed zwinięcia i odsłania
wskazaną warstwę wraz z grupami nadrzędnymi. Liczba rekordów
wpływa na zużycie pamięci i czas wczytywania. Brak danych warstw
nadal pozwala obejrzeć film i wybrać klatki.

## Filmy agenta

Item `published_video` pojawia się pod odpowiedzią po zakończeniu tury, także
przy zwiniętej aktywności. Podgląd z opcjonalnym podpisem otwiera ten sam odtwarzacz
co załączony film użytkownika. W odtwarzaczu można zapisać film na Androidzie
lub udostępnić go na iOS.

Okładka w rozmowie mieści się w obszarze 240 × 200 dp. Po otwarciu filmu
aplikacja mierzy miejsce między nagłówkiem a informacjami o pliku, już po
uwzględnieniu bezpiecznych krawędzi. Odtwarzacz zajmuje najwyżej 672 × 576 dp
i pokazuje cały obraz. Proporcje bierze z okładki, która uwzględnia obrót
nagrania, a przy jej braku z wymiarów ścieżki wideo. Do czasu odczytu wymiarów
przyjmuje 16:9. Przy bardzo wąskim obrazie pozostawia miejsce na przyciski,
a na wąskim pasku ukrywa licznik czasu. W trybie pełnoekranowym limity rozmiaru
podglądu nie obowiązują.

Telefon wybiera na okładkę klatkę około 300 ms od początku nagrania.
Dla krótkich filmów i nagrań o wysokiej przepływności wybiera wcześniejszą klatkę.
Gotowy obraz JPEG o dłuższym boku do 640 px trafia do prywatnej pamięci podręcznej
obrazów danego sparowania, pod kluczem odrębnym od miniatury z gatewaya.
Okładka pozostaje w otwartym odtwarzaczu do uruchomienia filmu lub przewinięcia.

Telefon przygotowuje po jednej widocznej okładce. Przez przypięty transport Connect
odczytuje na żądanie dekodera do 2 MiB na próbę, w blokach po 128 KiB.
Dwanaście pierwszych i cztery ostatnie bloki pozwalają odczytać także indeks MP4
na końcu pliku. Powtórne odczyty korzystają z tych samych bloków w pamięci.
Zniknięcie kafelka z ekranu, otwarcie filmu lub upływ 8 sekund kończy pobieranie.
Gdy brakuje danych lub urządzenie nie obsługuje kodeka, nadal można dotknąć
przycisku odtwarzania. Limit okładki nie ogranicza odtwarzania ani eksportu.

## Źródła sprawdzone dla tego wdrożenia

- [Expo SDK 58](https://expo.dev/changelog/sdk-58), [expo/fetch i Encoding APIs](https://docs.expo.dev/versions/v58.0.0/sdk/expo/).
- [Monorepos z Bun i Metro](https://docs.expo.dev/guides/monorepos/), [Connect przez fetch](https://connectrpc.com/docs/web/choosing-a-protocol/).
- [Camera](https://docs.expo.dev/versions/v58.0.0/sdk/camera/), [SecureStore](https://docs.expo.dev/versions/v58.0.0/sdk/securestore/), [Crypto](https://docs.expo.dev/versions/v58.0.0/sdk/crypto/).
- [Development builds](https://docs.expo.dev/develop/development-builds/introduction/), [Android emulator](https://docs.expo.dev/workflow/android-studio-emulator/), [Tailscale Serve](https://tailscale.com/docs/reference/tailscale-cli/serve).
- [Oficjalne aliasy TS 6 + TS 7](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/#running-side-by-side-with-typescript-6.0).

Aktualizacje OTA: [Updates SDK 58](https://docs.expo.dev/versions/v58.0.0/sdk/updates/),
[Fingerprint SDK 58](https://docs.expo.dev/versions/v58.0.0/sdk/fingerprint/) i
[podpisywanie EAS Update](https://docs.expo.dev/eas-update/code-signing/).

## Visuals agenta

Nowa karta pojawia się pod odpowiedzią po zakończeniu tury, także przy zwiniętej
sekcji pracy. Karty z wcześniejszych tur są dostępne podczas kolejnej.

Karta HTML przed Run rezerwuje 112 dp zamiast wysokości dokumentu. Jawna zgoda
i ostatnia wysokość są stanem pamięci sesji dla visuala i wersji, poza wierszem
listy i slotem WebView. Błąd lub watchdog cofa zgodę; unpair czyści cały stan.
Dokument nadal raportuje wysokość przez walidowany kanał shella, a WebView ma
jawne `flex: 0`. Androidowa lista nie odłącza natywnych podwidoków przez clipping;
odległe tury nadal są wirtualizowane.

Rezerwa listy wątku podąża za zmierzoną wysokością kompozytora i jego nakładek.
W czacie bota otwarcie composera przez przewijanie wymaga ruchu w stronę końca;
zatrzymanie momentum dotknięciem nie dziedziczy poprzedniego gestu.
Natywne kotwiczenie wątku nie ma progu autoscroll do zera.

Android uzgadnia końcową wysokość IME również przez zdarzenia `Keyboard` React Native,
w tym zmianę wysokości bez zamykania klawiatury. Natywne klatki nadal prowadzą animację;
zdarzenia końcowe zabezpieczają brakującą aktualizację. Wysokość uwzględnia pasek nawigacji
okna edge-to-edge. W wątku ta sama korekta trafia do kompozytora i do wiersza pod wiadomościami.
W czacie bota korekta uzupełnia inset obsługiwany przez `KeyboardChatScrollView`.

W Androidzie każdy `KeyboardWindow` ma jeden `GestureHandlerRootView`, obejmujący
zarówno listę pionową, jak i poziome scrolle tabel, kodu oraz diffów. Bloki nie tworzą
własnych korzeni pod pionowym scrollem; osobne okna modali zachowują własny korzeń.
Poziomy scroll nadal używa natywnego rozpoznawania kierunku i `nestedScrollEnabled`,
bez przejmowania każdego dotknięcia lub blokowania pionowych gestów na tabeli.

Arkusz Thread details na telefonie ma pełne położenie oraz położenie odsunięte
o 40% własnej wysokości. Przeciągnięcie poniżej 65% zamyka go; szybki ruch
w górę wraca do bliższego położenia. Animacja otwarcia jest oddzielona od offsetu
gestu. Zawartość ma stałą wysokość, scroll bez odbijania oraz początkowe safe areas
przekazane z okna aplikacji, bez oczekiwania na drugi pomiar po prezentacji.

Item `visual` ([agent-visuals.md](agent-visuals.md)) renderuje `react-native-webview`
(wersja przypięta przez SDK 58, `14.0.1`). Moduł nie ma config pluginu i nie dodaje
uprawnień, ale zmienia fingerprint, więc wychodzi tylko w nowym buildzie natywnym.

- **Dokument.** Klient pobiera spec przez `GetVisual` (Connect), waliduje go ponownie
  i kompiluje ten sam dokument z tym samym CSP co web (`compileVisual`, tryb `frame`).
  WebView dostaje `source={{ html }}` bez `baseUrl` (nieprzezroczysty `about:blank`)
  z zaufanym shellem (`@canopy/domain/visual-shell`), który montuje visual w
  `<iframe sandbox="allow-scripts" srcdoc>`. Iframe srcdoc dziedziczy CSP shella,
  dlatego oba dokumenty używają tego samego nonce montażu.
- **Ustawienia WebView** (`SandboxedWebView.tsx`): bez dostępu file/content/universal,
  `incognito`, bez shared i third-party cookies, bez DOM storage (kit go nie używa),
  bez cache, okien (`setSupportMultipleWindows={false}`, pusty `onOpenWindow`),
  mediów, geolokalizacji, zoomu, podglądu linków, debugowania i `injectedJavaScript`.
  `originWhitelist={["*"]}` kieruje każdy URL do `onShouldStartLoadWithRequest`
  (domyślna lista oddałaby inne schematy systemowi), a ten przepuszcza tylko pierwszy
  `about:blank` i `about:srcdoc` ramki potomnej.
- **Kanał.** Most React Native może być widoczny w każdej ramce (Android
  `WebMessageListener` z `*`, iOS `webkit.messageHandlers`), więc shell opakowuje każdą
  wiadomość portu tokenem montażu, którego ramka nie zna. Host odrzuca wiadomości bez
  tokenu, większe niż 8 KiB + koperta, a resztę przepuszcza przez wspólny z webem
  `VisualFrameInbox` (limity 10/s i 4 wysokości/s, parser, walidacja stanu względem
  spec). Wiadomości hosta (motyw, widoczność, reduced motion) idą przez
  `postMessage` z tym samym tokenem; shell przyjmuje je tylko bez `event.source`.
- **Budżet.** Najwyżej 1 aktywny WebView z visualem (`visual-slots.ts`). Visual
  montuje się, gdy jest widoczny i slot jest wolny; „Open visual” zabiera slot innemu
  visualowi, chyba że ten jest na pełnym ekranie. Poza ekranem pauza od razu,
  zwolnienie po 5 s; aplikacja w tle zwalnia od razu. Placeholder trzyma ostatnią
  wysokość. Cache spec LRU 16 / 2 MiB, stan kontrolek 64 wpisy / 256 KiB w
  `Paths.cache/visual-state.json`.
- **Chrome hosta.** Nagłówek z tytułem, „Version N”, „Open full screen” i menu
  „Visual actions”: „Save HTML” (Android, wybrany katalog) / „Share HTML” (iOS),
  „Copy spec”, „Cite visual” (cytat z `visual:<id>@<wersja>`) i lista wersji.
  Pełny ekran używa tego samego slotu; Escape z klawiatury go zamyka.
- **Stare buildy.** `TurboModuleRegistry.get("RNCWebViewModule")` sprawdza moduł przed
  importem renderera (ładowanego leniwie). Bez modułu zostaje karta `VisualSummary`:
  tytuł, „Version N” i „Open this visual on web or desktop.”.

Do sprawdzenia na urządzeniach przed udostępnieniem: brak dostępu ramki do mostu
i do plików, blokada nawigacji (na Androidzie `shouldOverrideUrlLoading` nie obejmuje
nawigacji http(s) ramek potomnych, a po 250 ms bez odpowiedzi JS przepuszcza; granicą
pozostają sandbox i CSP), przewijanie wewnątrz iframe w timeline, pamięć jednego
WebView oraz VoiceOver/TalkBack.
