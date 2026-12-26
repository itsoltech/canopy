# Pierwsze zadanie i odkrywanie możliwości Canopy

Status (2026-12-26, kod źródłowy). We wspólnym interfejsie web i desktop działają powitanie z trzema przykładami, **Set up Canopy**, import, **Explore Canopy** z filtrami i ulubionymi oraz interaktywna pomoc. Użytkownik może obejrzeć wynik przed konfiguracją agenta, przejść na własne dane lub włączyć przewodnik. Natywne aplikacje [iOS i Android](mobile.md#pierwsze-zadanie-i-odkrywanie-funkcji) korzystają z tego samego katalogu i wyszukiwarki z własną nawigacją i formularzami. Właściciel może wyłączyć wskazówki na wszystkich urządzeniach. Publiczny Quickstart pozostaje planem. Dostępność w nightly, beta i stable zależy od [wydania](release.md).

## Wskazówki i przykłady

**Settings → Appearance → Navigation → Account → Tips and examples** działa na koncie właściciela w webie, Desktopie i sparowanych aplikacjach mobilnych. Na nowej instalacji wskazówki są włączone. Aktualizacja istniejącej instalacji lub import bez zapisanego wyboru pozostawia je wyłączone. Starszy gateway bez [obsługi ustawienia](protocol.md#wskazówki-i-przykłady-w-api-ui) wymaga aktualizacji, żeby włączyć wskazówki.

Przy podpowiedzi otwórz **Tip options → Turn off all tips** i potwierdź zmianę. Znikają powitanie, skróty do Explore, przykłady w pustych widokach, propozycje przy plikach i linkach, podpowiedzi bota i sugestie po odpowiedzi. Paleta pomija pojedyncze przykłady. Zamyka się aktywny przewodnik. W webie i Desktopie kompozytor nowego wątku udostępnia zaawansowane opcje bez rozwijania menu. Na [iOS i Androidzie](mobile.md#szkice-i-kompozytor) układ przycisków pozostaje taki sam. Otwarty formularz i treść szkicu pozostają na miejscu.

**Explore Canopy** nadal można wyszukać w palecie poleceń lub otworzyć z **Tools** na telefonie. Działają też **Today**, **Copy answer**, **Use again**, szablony i harmonogramy. Pozostają wymagania konfiguracji, informacja o przekazywaniu treści do usługi modelu, sprawdzanie dostępu i ochrona istniejącego szkicu.

Po ponownym włączeniu wracają zapisane na urządzeniu ustawienia skrótu Explore, sugestii zadań i [rozpoznawania powtórzeń](threads.md#kolejny-krok-po-odpowiedzi). Przewodnik można uruchomić ponownie ręcznie. **Reset appearance** dotyczy tylko ustawień urządzenia.

## 1. Pierwszy wątek

Pod adresem **New thread** aplikacja pokazuje wprowadzenie na całej powierzchni okna, bez paska bocznego i nawigacji wątków. Czeka na potwierdzenie stanu gatewaya i pokazuje wprowadzenie, kiedy moduł Threads jest włączony i użytkownik nie ma jeszcze projektu, historii wątków ani własnego szkicu. Do sprawdzenia historii używa listy wątków i ostatniego wątku właściciela, dostępnego także po archiwizacji. Projekt systemowy **No project** pomija przy sprawdzaniu projektów. Bezpośrednie linki z wybranym projektem lub workspace’em otwierają zwykły kompozytor.

Automatyczne powitanie wymaga włączonych **Tips and examples** i zgody gatewaya (`ClientCapabilities.offer_onboarding`). Migracja `0192_gateway_onboarding` oznacza bazę inicjalizowaną od zera. Gateway zapisuje wersję pierwszego uruchomienia i oferuje powitanie na tej wersji. Aktualizacja istniejącej instalacji zachowuje zwykły ekran również wtedy, gdy baza nie zawiera jeszcze wątków albo klient nie ma zapisanych preferencji. Desktop Local korzysta z lokalnej bazy. Desktop Remote odczytuje stan sparowanego gatewaya. **Set up Canopy** w palecie działa również na istniejącej instalacji.

Powitanie pyta **What would you like to try?**. Wybór **Draft a follow-up email**, **Compare two offers** lub **Prepare for a meeting** otwiera od razu podgląd wyniku. Te zadania nie wymagają projektu ani podłączenia poczty. **Explore Canopy** otwiera całą bibliotekę, a **Set up Canopy** prowadzi do konfiguracji komputera i agenta. **Start a thread** (przy gotowym agencie) lub **Skip introduction** przechodzi do zwykłego kompozytora i zapisuje pominięcie na urządzeniu.

Jeśli dostępny jest podgląd importu, pod akcjami powitania sekcja **Import from your agents** wskazuje skille z `~/.agents/skills` i miejsce powrotu (**Settings → Import**). Przycisk **Preview import** dla połączonego workera właściciela otwiera wybór projektów T3 Code, wątków, skilli, instrukcji i ustawień. W grupie **T3 Code projects** można zaznaczyć także projekty bez wątków. **Add selected projects** zapisuje je na wybranym workerze. Wiadomości i ustawienia mają osobny przycisk importu. W podglądzie można wskazać dodatkowe katalogi `CLAUDE_CONFIG_DIR` na tym workerze i ponowić skan. Można też przejrzeć samą bibliotekę bez historii wątków. Skan rozpoczyna się po otwarciu podglądu. Samo otwarcie podglądu pozwala wrócić do powitania bez zapisywania danych. Przy braku workera wprowadzenie podpowiada, który komputer podłączyć. Po zaimportowaniu historii **New thread** działa w zwykłym trybie. Przy włączonym wyłącznie module Bots aplikacja otwiera jego stronę główną, a **Set up Canopy** można otworzyć z palety poleceń. [Nowy wątek](threads.md#no-project--rozmowy-na-maszynie) · [Import](import.md) · [Ustawienia](settings-map.md)

### Konfiguracja krok po kroku

**Set up Canopy** otwiera stronę z opisem `Choose a computer to set up an agent or import existing work.` Lista używa bieżącego stanu instalacji, sugeruje najbliższy krok i otwiera istniejące ekrany konfiguracji. Paleta poleceń **Set up Canopy** pozwala wrócić do listy w dowolnym momencie. Zapisany wybór workera przywraca się po powrocie z ustawień lub przeładowaniu strony w tym samym zakresie klienta i gatewaya.

Lista kroków, dawny adres przykładu `/setup/sample` i informacje o prywatności zajmują całą powierzchnię okna. Ustawienia otwarte w tym przepływie pokazują wybraną sekcję i przycisk **Back**, bez nawigacji ustawień. Kreatory, takie jak dodawanie workera, proxy i projektu, otwierają się nad bieżącym krokiem. **Back** zamyka ustawienia albo wraca z przykładu lub prywatności do poprzedniej strony. **Exit setup** otwiera zwykły widok **New thread** lub **Bots** i pomija automatyczne powitanie w Threads na tym kliencie. Po otwarciu pierwszego szkicu nawigacja aplikacji wraca.

| Krok | Tekst UI | Przebieg |
| --- | --- | --- |
| Worker | **Choose a computer** | Desktop Local od razu wybiera uruchomionego lokalnego workera. Serwer bez workera pokazuje **Add worker**. Desktop Remote korzysta z workerów sparowanego gatewaya. Nazwa wybranego komputera pojawia się też w następnych krokach. |
| Import | **Import from your agents** · **Preview import** | Przy wyborze workera można od razu przejrzeć dane z Claude Code, Codexa, Groka, Antigravity, Pi, Oh My Pi i T3 Code, przed logowaniem do dostawcy. Podgląd grupuje dane według rodzaju i pozwala wybrać źródło, w tym wspólny katalog skilli. Po powrocie **View import activity** prowadzi do wyniku. |
| Dostawca | **Set up an agent** · `Use an existing sign-in or connect to a model service.` | Pokazuje Claude Code, Codex, Grok i Antigravity. Dla Antigravity podaje polecenie logowania na workerze. Jeśli jest skonfigurowana instancja z dostępnym modelem, proponuje jej użycie. Przy brakującym CLI otwiera **Agent CLIs** z **Install** lub instrukcją ręczną. Przy konfiguracji natywnej prowadzi do **Device login** i odpowiedniej akcji logowania. |
| Własny endpoint | **Use a proxy** · `Choose a proxy or add a compatible endpoint.` | Opcjonalna ścieżka konfiguracji dostawcy. Otwiera wybór zapisanego **Proxy** lub **Add proxy**, po czym wraca z wybranym połączeniem do tej samej instancji. Użytkownik wybiera workera. Aplikacja czeka na dostępny model na tym workerze. |
| Projekty | **Add projects** · `Choose the directories you want your agent to work in.` | Krok opcjonalny. Pokazuje projekty lub workspace’y utworzone przez import. **Add project** otwiera istniejący kreator, a **Find Git repositories** pokazuje repozytoria w wybranym katalogu workera. |

Jedna dostępna instancja wystarcza, by przejść do zadania. **Explore Canopy** otwiera bibliotekę z przykładami także bez projektu, a **Start a thread** otwiera standardowy kompozytor. Użytkownik może wrócić do importu i projektów później. Po zapisaniu projektu lub zakończeniu importu lista odświeża stan i pokazuje wynik operacji. [Dodawanie workera](worker-config.md#dodanie-maszyny-z-ui) · [Instalacja CLI](provider-cli.md) · [Logowanie dostawców](provider-accounts.md#logowanie-i-wylogowanie-z-aplikacji) · [Proxy](proxies.md) · [Import](import.md#przepływ)

**Test connection** przy proxy sprawdza dostęp do katalogu modeli z gatewaya. Gotowość do użycia wybranej instancji wynika z dostępności modelu na docelowym workerze, a pierwsza rzeczywista odpowiedź potwierdza działanie całej ścieżki. Import historii używa bieżącego skanu CLI, jeśli jest dostępny dla wybranego workera. Przeniesienie istniejących danych Canopy prowadzi do instrukcji migracji lub odtworzenia kopii. [Test proxy](proxies.md#test-połączenia) · [Migracja Desktop Local](desktop.md#migracja-gatewaya-local) · [Odtworzenie kopii](deploy.md#ręczny-eksport-i-odtworzenie)

### Wyszukiwanie projektów Git

**Find Git repositories** prowadzi do wyboru katalogu na nazwanym workerze. Tekst `Choose a directory to find the Git repositories inside it.` zapowiada listę bezpośrednich podkatalogów oznaczonych jako Git w istniejącym odczycie katalogu. Lista pokazuje nazwę i ścieżkę, a dla już dodanych pozycji stan **Already added** na podstawie workera i ścieżki. Użytkownik zaznacza repozytoria pojedynczo lub przez **Select all** i zatwierdza je przyciskiem **Add selected**. Po częściowym błędzie wiersze dodane w tym skanie mają stan **Added**. Przycisk **Add selected** ponawia dodawanie pozostałych zaznaczonych katalogów. Ten sam wybór jest dostępny z **Add project → Find Git repositories**. Z pustej listy `No Git repositories in this directory.` można wrócić akcją **Choose directory** albo dodać wskazany katalog jako zwykły projekt. Także dla repozytorium głębiej w drzewie użytkownik może przejść do jego katalogu nadrzędnego. [Przeglądarka katalogów](ui-api.md) · [Tożsamość projektu](linked-computers.md#tożsamość-projektu-według-git-origin)

## 2. Biblioteka i szczegóły przykładu

Widok `/explore` jest dostępny z powitania, konfiguracji, szyny, szuflady, pustego wątku i palety poleceń. Grupuje zadania według celu. Biblioteka, paleta Mod+K, pomoc i podpowiedzi w nowym wątku korzystają ze wspólnych reguł rozpoznawania próśb po polsku i angielsku. „Napisz maila na podstawie notatek ze spotkania” prowadzi do szkicu e-maila, a „Please compare these two offers” do porównania ofert. Wyszukiwanie działa lokalnie i nie umieszcza treści prośby w adresie.

Enter w wyszukiwarce biblioteki otwiera pierwsze dopasowanie, a gdy pasujące przykłady są poza filtrem, pokazuje cały katalog. Przy braku wyników w katalogu przenosi pytanie do pomocy. W nowym wątku **See example** otwiera pasujący przykład bez wysyłania wpisanego polecenia. W obu widokach rozpoznana prośba o cykliczny przegląd wiadomości daje pierwszeństwo akcji **Plan a message check**.

Adres `/explore?task=<id>` wybiera zadanie z [katalogu](../apps/web/src/lib/features/explore/catalog.ts). Opcjonalny `project` wskazuje projekt. Każdy przykład pokazuje polecenie lub opis celu, fikcyjny **Sample result** i wymagania **What you need**. Dalej użytkownik może otworzyć szkic, edytor, listę albo właściwą konfigurację. Otwarcie przykładu nie uruchamia agenta, nie nadaje uprawnień i nie zapisuje harmonogramu.

### Przejście na własne dane

W przykładach e-maila, spotkania, porównania ofert, testów błędu, sprawdzenia strony i porównania produktów można przełączyć **Sample** na własny materiał. Wybór `input=own` pozostawia w szkicu samą instrukcję. Adres nie zawiera notatek, nazw dokumentów ani adresu sprawdzanej strony. Przed otwarciem nowego szkicu nadal obowiązuje [ochrona dotychczasowej wiadomości](#5-powrót-do-zadania-i-ukończenie-wprowadzenia).

**Open thread draft** otwiera kompozytor. Wklej notatki, opisy ofert lub zgłoszenie albo wybierz **Attach files**. W przykładach internetowych dopisz adres lub produkty. Gdy w szkicu pozostaje sama instrukcja, aplikacja podpowiada, czego brakuje, i blokuje wysłanie. Przy zadaniach dotyczących folderu **Choose a project** pozwala wskazać katalog pracy. Granty, dostęp do narzędzi i gotowość agenta są sprawdzane tak samo jak przy przykładzie.

### Które zadania mogę zacząć?

- **All examples** pokazuje cały katalog, także przykłady wymagające konfiguracji.
- **Ready to use** zawiera szkice, dla których klient znalazł odpowiedni model na dostępnym komputerze, miejsce pracy i wymagane narzędzia lub granty. Przy przykładzie podaje nazwę wybranego projektu. Otwarcie szkicu nadal wymaga decyzji właściciela, jeśli edytor zawiera już wiadomość.
- **For you** łączy ulubione, pięć ostatnio wypróbowanych przykładów i propozycje wynikające z konfiguracji. Gwiazdka dodaje lub usuwa ulubiony przykład. Sam podgląd nie zmienia historii. **Clear example history** czyści ostatnie przykłady i pozostawia ulubione.

Klient pamięta w tej karcie wybrany filtr. Na urządzeniu, osobno dla każdego gatewaya, przechowuje identyfikatory ulubionych i ostatnio użytych przykładów. Własne [szablony wiadomości](threads.md#ponowne-użycie-polecenia) zawierają również tekst zapisany przez właściciela.

### Widoczność skrótu w pasku bocznym

Przy włączonych wskazówkach **Hide from sidebar** i **Show in sidebar** w menu biblioteki zmieniają ten sam przełącznik co **Settings → Appearance → Navigation → Views → Explore Canopy**. Ukrycie skrótu zachowuje dostęp przez paletę, linki i **New thread**. W **Optional tools** można osobno wyłączyć **Task suggestions**. Obie preferencje są początkowo włączone i dotyczą urządzenia oraz bieżącego gatewaya.

## 3. Stany konfiguracji

- Przy włączonych **Tips and examples** i **Task suggestions** klient pokazuje w **New thread** trzy propozycje, dopóki kompozytor jest pusty i nie ma podpowiedzi zgłoszenia. Uwzględnia projekt, repozytorium, dostęp do Slacka i GitHuba, gotowość Agent Browser i obecność innych komputerów. Wklejenie adresu strony, linku do pull requestu lub komunikatu błędu może zastąpić listę akcjami **Add to draft**. Przy załącznikach klient rozpoznaje m.in. faktury, zestawy PDF, arkusze, obrazy i nagrania na podstawie nazw i typów plików. Wybór dopisuje instrukcję do szkicu, zachowuje treść i pliki. **Tip options → Hide task suggestions on this device** wyłącza te propozycje w kolejnych wątkach na tym urządzeniu dla bieżącego gatewaya.
- Przykłady bez projektu korzystają z **No project**. Przykłady projektowe wymagają aktywnego projektu i katalogu. Przy braku projektu **Add project** otwiera kreator nad zadaniem. Użytkownik może wybrać worker i przejść do konfiguracji właściwego komputera albo usługi modelu. Po powrocie klient sprawdza aktualny katalog modeli, logowanie i zgodność z wymaganym trybem dostępu.
- Przykłady korzystające z przeglądarki, pulpitu, poczty lub Slacka używają **Ask first**. Pozostałe szkice z biblioteki korzystają z **Read only**. Gotowość narzędzia wymaga instalacji, włączenia dla agentów i dostępności na wybranym workerze. Przed wysłaniem można zmienić model, uprawnienia i treść.
- **Catch up on Slack** rozróżnia konta Slack User i komunikację z botem. Sprawdza grant wybranego projektu albo osobny grant **No project**. W nowym wątku rozpoznane polecenie podsumowania Slacka bez dostępu udostępnia **Check Slack access**. Wybór **Connect Slack User** prowadzi do formularza z opcją powrotu do zadania. Użytkownik sam zatwierdza dostęp. [Powrót z konfiguracji](connectors.md)

## 4. Przykłady i wiadomości

| Zastosowanie | Następny krok |
| --- | --- |
| **Draft a follow-up email** | Wybierz **My notes** lub wypróbuj przykład. **Send to agent** przekazuje prośbę o szkic do agenta. Przykład nie wysyła e-maila. Po próbie **Use my own notes** otwiera wariant z własnymi danymi. |
| **Find emails that need a reply** | Wybierz konto Google Workspace lub Microsoft 365 z dostępem do poczty. Canopy sprawdza grant dla projektu lub **No project**. Możliwość odczytu skrzynki zależy też od uprawnień nadanych w usłudze. |
| **Plan tests for a bug** | Zmień fikcyjne zgłoszenie albo wyślij je w tej postaci. Ten sam przykład działa pod starszym adresem `/setup/sample`. |
| **Summarize this week’s changes** | Wybierz projekt i sprawdź źródła odpowiedzi. **Repeat weekly** proponuje cztery poniedziałki o 9:00 w strefie urządzenia. |
| **Catch up on Slack** | Wskaż kanał i sprawdź pierwsze podsumowanie. **Repeat daily** proponuje pięć uruchomień o 9:00. |
| **Review daily changes** | Otwórz wstrzymany szablon, wybierz projekt, agenta i porę, sprawdź podgląd i zdecyduj o włączeniu. |
| **Create a personal assistant** | Wybierz [rolę bota](bots-wizard.md), przejrzyj instrukcje i ustawienia. Przykładowe pytanie można edytować przed wysłaniem. |

Akcje [po odpowiedzi](threads.md#kolejny-krok-po-odpowiedzi) zależą od treści polecenia, uprawnień i stanu wątku. Klient pokazuje najwyżej jedną. Zapis harmonogramu wymaga potwierdzenia. Wyniki trafiają do wybranego wątku. W **Thread details → Scheduled tasks** można wstrzymać zadanie.

### Ask about Canopy

Pytanie można wpisać w kilku wierszach. **Enter** przenosi fokus do odpowiedzi, a **Shift+Enter** dodaje wiersz. Wybranie pozycji z **Common questions** również przenosi do odpowiedzi. **Clear question** lub **Esc** w polu czyści pytanie. Żadna z tych czynności nie wysyła wiadomości do agenta.

`/explore?help=1` pokazuje stan bieżącego gatewaya. Podsumowanie uwzględnia liczbę komputerów online i projektów, rozpoznane połączone usługi, dostęp do narzędzi i ustawienia modułów. Połączenie konta nie potwierdza dostępu do każdego projektu lub kanału. Pomoc zachowuje wskazany projekt. Gdy nie wybrano projektu, a dokładnie jeden ma dostęp do Slacka lub poczty i gotowego agenta, link otwiera przykład z tym projektem. Przed otwarciem szkicu aplikacja ponownie sprawdza cel. Podpowiedź **Review a pull request** wymaga repozytorium GitHub i konta wbudowanej integracji GitHub. Sam grant narzędzi MCP nie zapewnia dostępu do widoku Pull requests.

Wbudowane odpowiedzi i słownik działają lokalnie. Podpowiedzi ustawień korzystają z listy sekcji dostępnych w tym kliencie. **Ask an agent in a thread** pozwala przejrzeć pytanie, wersję klienta i krótkie podsumowanie konfiguracji przed otwarciem szkicu. Klient nie dopisuje nazw projektów, ścieżek, identyfikatorów kont ani wartości poświadczeń.

Pytania o **Tips and examples**, **Today**, **Explore Canopy** i oba rodzaje podpowiedzi otwierają opis skutku i aktualnego stanu ustawienia. **Show me where** prowadzi do odpowiedniego przełącznika. Użytkownik sam decyduje o zmianie. Zamknięcie ustawień przywraca pytanie. Pytanie o dzisiejsze zadania prowadzi przez **Open Today** do [przeglądu dnia](threads.md#przegląd-dnia).

### Poranny przegląd wiadomości

Pytanie o codzienne sprawdzanie wiadomości, np. „Czy możesz rano sprawdzać pilne wiadomości?”, otwiera planowanie w **Ask about Canopy**. Do tego samego formularza prowadzi **Plan a message check** oraz adres `/explore?help=messages`.

Przy prośbie „Chciałbym każdego ranka wiedzieć, czy ktoś czeka na moją odpowiedź” klient pokazuje fikcyjny **Sample result** i pyta o źródła. Po ich wyborze sprawdza dostęp do kont i proponuje przegląd wiadomości wymagających odpowiedzi. Samo otwarcie podglądu nie odczytuje poczty ani rozmów.

Klient rozpoznaje przegląd codzienny, w dni robocze lub raz w tygodniu. Prośba „Summarize #launch in Slack every weekday at 8 AM” proponuje podsumowanie kanału `#launch` w dni robocze o 8:00 w strefie urządzenia. Nazwa kanału, np. `#monday`, nie wyznacza dnia. Przy braku jednoznacznej godziny klient proponuje 9:00, a dla tygodnia bez wskazanego dnia poniedziałek.

Przy przejściu z biblioteki, palety, nowego wątku lub [konfiguracji kont](connectors.md) treść własnej prośby można odczytać raz z pamięci tej karty dla bieżącego gatewaya. Po wygaśnięciu, pełnym przeładowaniu lub otwarciu linku w nowej karcie klient prosi o ponowne wpisanie treści. Nie zastępuje jej domyślną prośbą o pilne wiadomości.

1. Wybierz **Email**, **Slack** albo **Both**. Sprawdź projekt i agenta. Do obu źródeł potrzebne są granty w tym samym projekcie. Przy brakującym dostępie przejdź do [Connectors](connectors.md) i wróć do zadania.
2. **Review schedule** pokazuje polecenie, komputer, model, uprawnienia **Ask first** i proponowane terminy. Własne polecenie zachowuje treść prośby. Gotowy przykład dotyczy pilnych wiadomości z ostatnich 24 godzin. W obu przypadkach instrukcje zabraniają agentowi wykonywania poleceń z przeczytanych wiadomości, wysyłania odpowiedzi i wprowadzania zmian. Początkowy limit to pięć uruchomień. Można zmienić treść, częstotliwość, godzinę, strefę i limit.
3. **Schedule** ponownie sprawdza dostęp do kont i zapisuje zadanie. Każde uruchomienie tworzy osobny wątek. Agent może poprosić o zgodę lub wybór konta. Potwierdzenie podaje zapisany termin i warunek zakończenia. Link **open Scheduled tasks** prowadzi do listy, na której można edytować lub wstrzymać zadanie.

## 5. Powrót do zadania i ukończenie wprowadzenia

- Aplikacja zapisuje pominięcie i wybór workera w preferencjach klienta dla bieżącego gatewaya. Powrót z ustawień lub przeładowanie odtwarza stronę konfiguracji z bieżącym stanem workera. **New thread** ma jeden wspólny szkic dla wszystkich projektów i workspace’ów. **Keep draft** [wznawia dotychczasowy szkic](threads.md#przegląd-dnia) w zapamiętanym miejscu. Jeśli nie można go ustalić, klient prosi o wybór projektu. **Replace draft** po ponownym sprawdzeniu zastępuje ją wraz z załącznikami i ustawieniami oraz otwiera właściwy workspace. Trwająca wysyłka, blokada lub przesyłanie plików chronią szkic przed zastąpieniem.
- Potwierdzenie utworzenia wątku po wysłaniu wiadomości zapisuje ukończenie wprowadzenia dla tego klienta i gatewaya. Po pominięciu wprowadzenia czy po pierwszym wysłaniu **Set up Canopy** nadal otwiera się z palety poleceń. Podczas błędu tury można korzystać ze zwykłego ponowienia w wątku.
- Przy włączonych wskazówkach **Show me how** jest dostępne we wszystkich 27 przykładach. Dla 14 szkiców prowadzi przez przygotowanie zadania, sprawdzenie wiadomości i odczyt wyniku w wątku. Pozostałe 13 prowadzi do widoków botów, integracji, pull requestów, harmonogramu, przepływów, skilli, pamięci lub telefonu. Wskazówka zmienia się po wykonaniu czynności, również w obsługiwanych oknach dialogowych. Gdy brakuje dostępu lub danych, wskazuje wymagany krok.
- **Show** przewija do wskazanego elementu. Przewodnik nie klika, nie przyznaje dostępu, nie wysyła wiadomości i nie zapisuje zmian za użytkownika. **End guide**, zmiana zadania lub pełne przeładowanie kończy prowadzenie. Klient nie zapisuje historii przewodnika.
- Widoki korzystają z komponentów i skali Canopy. Klawiatura pozwala przejść od listy do szczegółów, do ustawień i z powrotem do tej samej akcji. W wąskim webie wymagania, akcja i wynik układają się w jednej kolumnie. Statusy ładowania mają zarezerwowane miejsce i są dostępne dla czytnika ekranu. [Skala UI](ui-scale.md) · [Przegląd UI](ui-review.md) · [Reguły tekstów](copy.md)

## 6. Prywatność i dostęp agentów

Informacja pojawia się przy decyzji, której dotyczy. Odnośnik **Learn about privacy** na stronie konfiguracji i przy pierwszej wiadomości prowadzi do stałej strony **Privacy and agent access**, dostępnej również po pominięciu wprowadzenia. Przykłady otwierające szkic mają ten sam odnośnik.

| Moment | Tekst UI | Zachowanie |
| --- | --- | --- |
| Podgląd przykładu | **Sample result** | Wynik pochodzi z fikcyjnych danych. Odczyt podglądu wyświetla przygotowaną treść bez uruchamiania agenta. |
| Wybór workera | The agent runs on “{worker.name}”. | Obok wyboru miejsca wykonania. Nazwa workera pozostaje widoczna w kompozytorze. |
| Pierwsze wysłanie zadania | The agent can send messages, file contents and tool results to the configured model service. | Wskazówka obok kompozytora przed pierwszym wysłaniem, także w zwykłym **New thread** po pominięciu wprowadzenia. Korzysta z istniejących pickerów, które pokazują agenta, workera i tryb uprawnień. |
| Konfiguracja proxy lub własnego endpointu | Your endpoint receives the agent’s model requests. Check how it handles task data. | Informacja w ścieżce konfiguracji odsyła do **Open provider settings**. Przy proxy pokazuje nazwę instancji i zdanie `A proxy can forward your task data to another service.` Pokazuje nazwę usługi docelowej, jeśli wynika z konfiguracji. |
| Wybór uprawnień | Use the least access your task needs. You can review requests in the thread. | Obok istniejącego pickera, który pokazuje opisy trybów i otwiera potwierdzenie przy wyborze **Full access**. |

Wskazówka przed wysłaniem pojawia się do pierwszego potwierdzonego wysłania w zakresie klienta i gatewaya. Ma miejsce w układzie kompozytora i działa jako tekst z linkiem. Nie wymaga dodatkowego potwierdzenia. Po zmianie instancji lub workera kompozytor od razu pokazuje aktualny wybór. Odczyt strony o prywatności nie wysyła wiadomości ani nie zmienia uprawnień.

### Tekst strony Privacy and agent access

| Nagłówek | Tekst UI |
| --- | --- |
| Who provides the agent | `Anthropic, OpenAI and xAI build and maintain the agents. Canopy starts the agent software on the worker you choose. Canopy manages thread history, approvals and access to its tools.` |
| Where task data goes | `Your gateway stores thread history and attachments. The agent can send task data to the configured model service. Check that service’s data policy for your account.` |
| What the agent can do | `The model proposes actions. The agent software carries them out using the access it has. Available actions depend on the permission mode, operating system and granted tools. Review changes and approval requests in the thread.` |
| Read only and data sharing | `Read only limits what the agent can change. The model service can still receive content the agent reads.` |
| How to share a secret | `Use the private secret card when an agent asks for a secret. For provider keys, use Settings → Providers or Settings → Proxies.` |

W rozwijanych szczegółach **How the agents connect** pokazujemy `Canopy uses the Claude Agent SDK to run Claude Code. It connects to Codex app-server and Grok CLI over standard input and output (stdio). Grok uses the Agent Client Protocol (ACP).`

Canopy przekazuje tryb uprawnień do oprogramowania agenta oraz egzekwuje dostęp do własnych narzędzi i konektorów. Polityka przechowywania danych przez usługę modelu zależy od użytego konta i trasy, w tym operatora proxy lub własnego endpointu. Pliki sesji samego agenta mogą też pozostać na workerze. [Architektura](architecture.md) · [Claude](claude-adapter.md) · [Codex](codex-adapter.md) · [Grok](grok-adapter.md) · [Konektory](connectors.md) · [Uprawnienia narzędzi](automation-tools.md#grant-workera-i-uprawnienia-tury) · [Sekrety](secrets.md) · [Proxy](proxies.md)

## 7. Publiczny Quickstart

Plan kolejnego etapu.

Link **Open quickstart** prowadzi do sekcji **Quickstart** w publicznym README. Sekcja zaczyna się od zdania `Choose where you want your agents to work.` i prowadzi do istniejących instrukcji dla wybranego wydania. Każda ścieżka kieruje do **Set up Canopy**, a po przygotowaniu agenta do pierwszego zadania.

| Tytuł ścieżki | Opis po angielsku | Prowadzi do |
| --- | --- | --- |
| Use this computer | Run Canopy and its worker on this computer. | Instalator desktopu, wybór **Local**, agent CLI i dostęp do modelu na tym komputerze. |
| Set up a server | Run Canopy on a server and choose where your agents run. | Wdrożenie serwera, dostęp do webu, dodanie workera na maszynie z potrzebnymi plikami. Docker i SSH są wariantami instrukcji. |
| Connect desktop | Open an existing Canopy server in the desktop app. | Wybór **Remote**, zaproszenie z **Network access** i użycie workerów serwera. |

W instrukcjach dostępu do modelu pokazujemy użycie wykrytego logowania CLI i konfigurację własnego endpointu jako warianty. Instrukcja dla brakującego CLI prowadzi do instalacji na workerze. [Instalacja](../README.md#installation) · [Wdrożenie](deploy.md) · [Dostęp sieciowy](network-access.md) · [Profile dostawców](worker-config.md#8-profile-dostawców)

Ścieżka **Use this computer** wyjaśnia `Local mode runs the worker on this computer. The agent uses your configured model service.` Przed udostępnieniem webu ścieżka **Set up a server** pokazuje `Canopy web has no built-in sign-in. Anyone with access can act as the owner. Use a private network with access controls or a proxy with authentication.` Ścieżka **Connect desktop** kieruje do parowania z zaufanym gatewayem i do instrukcji cofnięcia dostępu urządzenia. [Ochrona webu](deploy.md#dostęp-do-web-reverse-proxy-i-tailscale) · [Parowanie desktopu](desktop-remote-frontend.md#parowanie-i-bezpieczeństwo)

## 8. Kryteria odbioru

1. Na świeżym desktopie **Local** użytkownik dochodzi do pierwszej odpowiedzi zarówno z wykrytym logowaniem, jak i po instalacji CLI lub logowaniu. Po powrocie z ustawień zostaje w tym samym przykładzie.
2. Na świeżym serwerze bez workera **Add worker** prowadzi do istniejącego kreatora. Po połączeniu i skonfigurowaniu modelu ten sam przykład jest gotowy do użycia. Sparowany desktop **Remote** dla tego serwera korzysta z widocznego workera bez drugiej rejestracji.
3. Przy wolnym starcie, workerze offline i nieznanym stanie konta aplikacja pokazuje właściwe stany. Przechodzi do gotowości po zdarzeniu, które potwierdza odpowiedni stan. Po błędzie tury można wrócić do zadania z zachowaną wiadomością.
4. Aktualizacja istniejącej instalacji otwiera zwykły kompozytor także na pustej bazie i w nowym profilu przeglądarki. Taki sam efekt mają pominięcie wprowadzenia, działający projekt, wcześniejsza historia lub obecny szkic. **Set up Canopy** można otworzyć z palety poleceń. Zmiana gatewaya lub wyłączenie Threads aktualizują dostępne akcje.
5. Przykład pokazuje podpisany wynik na fikcyjnych danych i daje użytkownikowi możliwość edycji szkicu przed wysłaniem. Przy odpowiedzi na tygodniowy raport można otworzyć i anulować harmonogram.
6. Widoki przechodzą przegląd w przeglądarce i w desktopie z wąskim oknem. Próba obejmuje długie nazwy projektu i workera, nawigację klawiaturą, utratę połączenia oraz powrót z ustawień. Teksty UI przechodzą [audyt językowy](copy.md#8-copy-audit-after-a-feature-checklist).
7. Przed pierwszym wysłaniem użytkownik może wskazać, na którym komputerze działa agent, gdzie może trafić treść zadania i jakie uprawnienia ma wątek. Próba obejmuje logowanie natywne, własny endpoint lub proxy oraz ścieżkę po pominięciu wprowadzenia. **Privacy and agent access** jest dostępne także później.
8. **Hide from sidebar** ukrywa skrót w obu wariantach nawigacji także po przeładowaniu. Paleta zachowuje dostęp do biblioteki. **Show in sidebar** i przełącznik w Settings przywracają skrót także przy włączonym wyłącznie module Bots.
9. **Set up Canopy** prowadzi przez wykryte logowanie, brak CLI oraz wariant z proxy. Po powrocie z ustawień wskazuje ten sam worker. Import można przejrzeć przed skonfigurowaniem modelu. Po imporcie kreator pokazuje utworzone projekty.
10. **Find Git repositories** pokazuje repozytoria bezpośrednio w wybranym katalogu na właściwym workerze. Dodanie następuje po zatwierdzeniu wyboru. Już użyte ścieżki są widoczne jako **Already added**. Pusty wynik pozwala wybrać inny katalog lub dodać zwykły projekt.

## 9. Plan pilotażu z pięcioma nowymi użytkownikami

Każda osoba zaczyna w oddzielnej instalacji demonstracyjnej z fikcyjnymi notatkami i projektem. Prowadzący podaje cele bez nazw przycisków.

1. Przygotuj wiadomość po spotkaniu. Nie wysyłaj jej do odbiorców.
2. Uzyskaj raport ze zmian w projekcie. Zaplanuj kolejne raporty na poniedziałki. Pokaż, gdzie odbierzesz raport i jak wstrzymasz zadanie.
3. Znajdź samodzielnie inne przydatne zastosowanie. Wypróbuj je i wyjaśnij, jakiego dostępu potrzebuje.

Dla każdego zadania odnotuj czas do pierwszego użytecznego wyniku, miejsca zawahania, liczbę próśb o pomoc i samodzielne ukończenie. Sprawdź zgodność treści, projektu i terminu w harmonogramie z celem uczestnika. Po próbie zapytaj, kto udostępnia model i czy plik przeczytany w trybie **Read only** może trafić do usługi modelu.

Kryterium powodzenia pilotażu to co najmniej cztery osoby na pięć, które samodzielnie przygotują wiadomość, ustawią właściwy harmonogram raportu i znajdą dodatkowe zastosowanie Canopy.
