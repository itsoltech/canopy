# Autoresearch

Status (2027-01-01, kod źródłowy). Web, Desktop i [aplikacje na iOS i Androida](mobile.md#autoresearch)
mają osobny widok **Autoresearch** z [podglądem pracy agentów](#praca-agenta-na-żywo).
Web i Desktop dzielą widok badania na **Overview**, **Hypotheses** i **Setup**.
W szerokim oknie historia badań pozostaje obok otwartego badania i formularza.
Historia zawiera też [lokalne szkice](#szkice-badań). Można wyjść do wątków
podczas planowania i wrócić po propozycję agenta.
Formularz zaczyna się od celu badania. W **Web sources** opcja **Set item target**
ustawia [liczbę pozycji i oczekiwany odsetek akceptacji](#zbiór-z-ocenami).
Propozycja wyróżnia zmianę celu, a podsumowanie przed startem pokazuje go
oddzielnie od treści instrukcji.
Przed startem można zmienić [uprawnienia agentów](#uprawnienia-agentów).
Wątki badań mają osobny filtr, a zakończone przebiegi można
[usunąć wraz z wynikami](#usuwanie-badania). Plan można ułożyć w rozmowie, wpisać ręcznie
albo odtworzyć z szablonu lub historii. Planista obsługuje podnagłówki Markdown.
Jeśli propozycja wymaga poprawy, Canopy podpowiada treść odpowiedzi.
Gateway zapisuje w SQLite każdą próbę osobno.
Przechowuje pełne analizy i recenzje oraz [raport końcowy](#raport-końcowy) lub jego podgląd.
W **Web sources** planista może zaproponować [zbiór z ocenami poszczególnych pozycji](#zbiór-z-ocenami).
Web i Desktop eksportują również [pakiet dokumentów](#pakiet-dokumentów) z wcześniejszych badań.
Widoki obsługują tysiące rund, grupowanie gałęzi, porównania, przypinanie i synchronizację
zmian. [Eksperymenty rozproszone](#badanie-rozproszone) obsługują do ośmiu workerów,
przydział maszyn z puli i wersje plików. W obu metodach natywnych można włączyć
[automatyczny dobór agentów](#role-i-strategia). Dostępność w kanałach zależy od [wydania](release.md).

## Pierwsze badanie

Na komputerze otwórz **Autoresearch** (`/autoresearch`, Mod+9). Na telefonie wybierz
**Tools → Open Autoresearch**. W historii wybierz **New run**. Przy pierwszym badaniu
na komputerze od razu zobaczysz formularz.

| Metoda | Co przygotować | Kto ocenia wynik |
| --- | --- | --- |
| **Web sources** | Pytanie. Można wybrać **No project**. | Drugi wątek Canopy sprawdza dowody i źródła. |
| **Experiment** | Projekt Git, skrypt pomiarowy i metrykę. Do zmian kodu także obraz Dockera. | Skrypt uruchomiony przez workera. Gateway porównuje liczby. |
| **Scenario file** | [Scenariusz v2 i zgodny program](#scenariusz-v2) na workerze. | Zainstalowany program prowadzi badanie według pliku. |

1. W **Research question** opisz cel i oczekiwany wynik, np. „Przygotuj dla realizatora
   poradnik miksu wokalu. Podaj ustawienia początkowe, źródła i test odsłuchowy dla każdej techniki”.
   Wybierz metodę, projekt, workspace na swoim workerze, agenta i model. W Web i Desktop
   metodę zmienisz u dołu pola pytania. Gdy wybrany projekt ma jeden workspace
   i jego worker jest online, formularz uzupełni ten wybór.
2. Przed wysłaniem pytania możesz ustawić liczbę rund, czas i budżet. Rozwiń
   **Run limits** w Web i Desktop albo **Message and run limits** w aplikacji mobilnej.
   Planista może zaproponować niższy limit. W metodzie **Scenario file** limity określa plik.
   **Plan research** na komputerze i **Plan with agent** w aplikacji mobilnej
   wysyłają agentowi bieżącą konfigurację wraz z wiadomością. Domyślną wiadomością
   jest pytanie. Możesz osobno dodać wskazówki dla planisty. Agent może dopytać
   o szczegóły w tym samym wątku. Aby samodzielnie przygotować badanie,
   wybierz **Set up manually** i uzupełnij **Research instructions**.
3. Porównaj propozycję ze swoim planem. **Apply proposal** przenosi ustawienia do
   edytora. Możesz je zmienić, kontynuować rozmowę lub zmienić metodę. Wybierz skrypt
   i zakres zmian samodzielnie. Przy **Scenario file** agent jedynie doradza.
4. W badaniach prowadzonych przez Canopy sprawdź limity w **When to stop** (Web i Desktop)
   lub **Run limits** (aplikacja mobilna) oraz **Agent permissions**. Przy pomiarach
   sprawdź zakres dostępu i zaznacz zgodę na użycie zaufanego środowiska.
   **Validate setup** sprawdza wybór workera, profilu i modeli. W **Experiment**
   dodatkowo sprawdza migawkę Git i dostępność interpretera bez uruchamiania skryptu.
   W **Scenario file** uruchamia polecenie walidacji zainstalowanego programu.
5. Przeczytaj podsumowanie i wybierz **Start research**, **Start experiment** lub
   **Start scenario**. W oknie **Review before starting** na komputerze możesz
   wrócić do formularza przez **Edit setup**. Bez zmian ponownie otworzysz
   podsumowanie przez **Review setup**. Edycja wymaga ponownego sprawdzenia. Rozmowa,
   zapis szablonu i walidacja nie uruchamiają badania.
6. Otwórz rundę, aby sprawdzić analizę, dowody, źródła, pliki lub pomiary.
   **Export report** zapisuje Markdown także przed ukończeniem badania.
   W **Web sources** na komputerze wybierz **Run actions → Export documents (ZIP)**,
   żeby pobrać osobne dokumenty.
   Na komputerze gotowy raport znajdziesz na początku **Overview**, a na iOS
   i Androidzie w **Report**.

Badanie wymaga włączonego modułu Threads.
Jeśli agent potrzebuje decyzji, otwórz jego wątek z widoku badania. Rozmowa
planistyczna korzysta z osobnego wątku i może generować koszty przed startem.
Jej koszt nie wchodzi do budżetu przebiegu. W projekcie agent dostaje nowy worktree.
Planista może zaproponować pytanie, instrukcje, strategię, bardziej restrykcyjne
limity, kryteria oceny, serię parametrów, etapy i dodatkową ochronę plików.
Wybór workera, dostępu, cache i plików do zmiany pozostaje przy właścicielu.

Każda sekcja propozycji może mieć do 4000 znaków łącznie ze składnią Markdown.
Podnagłówki od `###` do `######` pozostają częścią tekstu. Jeśli agent przekroczy
limit sekcji, Canopy podaje jej nazwę i długość. Gdy propozycja jest za długa,
ma błędny format lub zawiera niedozwolone ustawienia, formularz podpowiada
prośbę o poprawkę w pustym polu **Reply to the agent**. Możesz ją zmienić lub
usunąć. Dopiero **Send reply** wysyła wiadomość do tego samego wątku.

W webie i Desktopie propozycja agenta i podsumowanie przed startem pokazują
dosłowną treść instrukcji. Długie wiersze zawijają się w obrębie formularza.
Po rozpoczęciu badania **Overview** pokazuje dotychczasowe wyniki. Wybór rundy
otwiera jej szczegóły w **Hypotheses**. W **Setup** sprawdzisz pełną treść
pytania, ustawienia i zużycie. Długie pytanie rozwija **Show full question**.
Instrukcje zachowują listy, akapity i wyróżnienia Markdown. Przycisk kopiowania
przy **Research instructions** kopiuje oryginalny tekst wraz ze składnią Markdown.

### Szkice badań

Zacznij wpisywać pytanie lub wiadomość do agenta albo zmień ustawienia.
Canopy dodaje szkic do historii jeszcze przed wysłaniem pierwszej wiadomości.
Możesz otworzyć **New run** i przygotować kilka niezależnych planów.
Na telefonie długie pytania, wiadomości i instrukcje przewiniesz wewnątrz pola.
Przeciągnij poza polem, żeby przejść do dalszej części formularza.

Po wysłaniu wiadomości możesz od razu przejść do **Threads**. Wróć do
**Autoresearch** i wybierz szkic według pytania lub pierwszej wiadomości.

- W Web i Desktop szkice znajdziesz po lewej w **Drafts in this tab**.
  W wąskim oknie otwórz **Drafts and runs**. Szkice należą do bieżącej karty
  lub okna i wybranego gatewaya. Przetrwają odświeżenie, jeśli przeglądarka
  pozwala na zapis w sesji. Zamknięcie karty lub okna może je usunąć.
- Na iOS i Androidzie sekcja **Drafts** jest nad historią badań.
  Szkice pozostają w pamięci aplikacji do jej ponownego uruchomienia
  lub zmiany sparowania.

Szkice nie synchronizują się między urządzeniami. Aby zachować gotową
konfigurację na później, zapisz [szablon](#szablony-kopie-i-nowe-gałęzie).
**Discard draft** usuwa lokalny formularz po potwierdzeniu. Wątek planowania
pozostaje dostępny, a agent może dokończyć wysłane zadanie.

Po powrocie zobaczysz rozmowę, niewysłaną wiadomość i ustawienia. Canopy
sprawdza odpowiedź w wątku planisty bez ponownego wysłania pytania.
W Web i Desktop w widoku **Agent plan** rozwiniesz skrócone pytanie przez
**Show full question**. Najnowsza odpowiedź jest widoczna od razu.
Poprzednie wiadomości znajdziesz w **Earlier messages**, a pełny wątek
otworzysz przez **Open planning thread** również podczas edycji ustawień.
Jeśli odświeżysz stronę przed potwierdzeniem wysyłki, może być konieczne
ręczne ponowienie tej samej wiadomości z tymi samymi ustawieniami.
Jeśli ustawienia różnią się od wysłanych, poproś agenta o aktualizację
propozycji. Po zmianie projektu, workspace’u lub modelu kolejna wiadomość
rozpocznie nową rozmowę.

Otwarty ponownie szkic wymaga ponownej walidacji i sprawdzenia uprawnień.
Po potwierdzonym starcie badania szkic znika z listy.

### Uprawnienia agentów

W **Web sources** i **Experiment** pole **Agent permissions** zaczyna od trybu
nowych wątków w projekcie. Jeśli projekt nie ma własnego ustawienia, obowiązuje
tryb właściciela. Bez ustawień lub gdy agent nie obsługuje tego trybu, zobaczysz
**Ask first**. Możesz zmienić tryb tylko dla tego badania. Wybrany tryb widać
w podsumowaniu przed startem, a później w **Run settings**.

Wybierz **Sandbox**, żeby agent mógł korzystać z dostępnej przeglądarki bez
zatwierdzania każdej czynności i uruchamiać polecenia w sandboxie.
[Dostęp do narzędzi](automation-tools.md) nadal zależy od grantów workera.
**Full access** pozwala też uruchamiać polecenia poza sandboxem i wymaga
workera z włączonym pełnym dostępem.

Badacz, recenzent i wykonawca używają wybranego trybu we wszystkich rundach,
także po wznowieniu i przy pisaniu raportu. Zmiany ustawień projektu dotyczą
przyszłych badań. Kopie, gałęzie i szablony pobierają aktualne ustawienia
nowych wątków. Rozmowa o planie przed startem i starsze badania bez zapisanego
trybu zachowują **Ask first**. Uprawnienia skryptu pomiarowego i programu
**Scenario file** pozostają niezależne od uprawnień agentów.

### Szablony, kopie i nowe gałęzie

- **Manage templates** na komputerze i **Templates** na telefonie pozwalają zapisać
  do 50 nazwanych konfiguracji właściciela. **Use template** zastępuje otwarty szkic.
  Szablon nie zachowuje zgody ani potwierdzenia wersji. Unikaj sekretów w ustawieniach.
- **Clone setup** na komputerze i **Clone run** na telefonie otwierają ustawienia
  poprzedniego badania do edycji. Koszty i historia prób zostają w oryginale.
- W ukończonej próbie metody **Experiment** wybierz **Branch from here** lub
  **Branch from trial**. Możesz wybrać również odrzuconą próbę albo pomiar bazowy.
  Nowy przebieg mierzy od początku jej parametry i pliki na tym samym commicie,
  w tym samym projekcie i z tym samym skryptem. Pliki muszą się mieścić w nowych
  uprawnieniach. Początkowy cache jest pusty. Wynik staje się rundą 0 nowego badania.
- **Queue a hypothesis** dodaje pomysł do trwającego lub wstrzymanego badania.
  W natywnej kolejce mieści się do 32 pomysłów po 1000 znaków. Badacz otrzymuje
  je w kolejności zgłoszenia. Trwająca już tura nie zużywa nowej sugestii.
  Warunki zakończenia nadal obowiązują, więc nie każdy pomysł musi zostać sprawdzony.

## Praca agenta na żywo

Otwórz badanie z historii. W **Web sources** i **Experiment** na komputerze panel
**Agent activity** znajduje się w **Overview** pod wynikami. Otwiera się automatycznie,
jeśli badanie trwa. Na telefonie stuknij **Show agent activity** pod pytaniem.
Nie trzeba czekać na zamknięcie pierwszej rundy.

**Follow active** pokazuje, kto teraz pracuje. Przy badaniu źródeł zobaczysz,
jak badacz (**Researcher**) przekazuje hipotezę recenzentowi (**Reviewer**).
W eksperymencie z osobnym wykonawcą (**Implementer**) możesz śledzić przygotowanie
zmiany. W czasie pomiaru pracuje worker. Ostatnie wpisy pozostają do wglądu.
Jeśli wątek jeszcze nie powstał, panel poinformuje o tym.

Wybierz nazwę roli, żeby pozostać przy jej wątku. Przewijanie wstecz wstrzymuje
automatyczne podążanie za nowymi wpisami. Na komputerze **Jump to latest**,
a na telefonie strzałka w dół przenosi do ostatniego wpisu. Po ręcznej zmianie
roli wybierz **Follow active**, aby wrócić do automatycznego wyboru.

Panel pokazuje publiczne aktualizacje, odpowiedzi i opisy czynności, np.
wyszukiwane hasło lub nazwę edytowanego pliku. Zawartość zależy od zdarzeń
udostępnianych przez agenta. Podgląd obejmuje do 60 wpisów z ostatnich pięciu tur
wybranego wątku. Dłuższy tekst, kod i wcześniejsze tury otworzysz przez
**Open thread**. W tym samym wątku możesz odpowiedzieć na pytanie lub prośbę
o zgodę. **Scenario file** działa w zewnętrznym programie i nie udostępnia
takiego wątku.

### Gdzie są wątki badania

Canopy przypisuje rolę w chwili tworzenia wątku. Tytuł możesz zmienić.
**Threads** domyślnie pomija te rozmowy na liście, w archiwum i przy wyszukiwaniu
wiadomości w projekcie. Wybierz **Filter threads → Include research threads**,
aby je zobaczyć. Każde urządzenie pamięta własny wybór.
[Filtr](threads.md#filtr-menu-i-archiwum) nie blokuje bezpośrednich odnośników.

Jeśli agent potrzebuje Twojej odpowiedzi lub zgody, wątek pojawi się na liście.
Badacz, wykonawca i recenzent nie wysyłają osobnego alertu po każdej turze.
Po zakończeniu, zatrzymaniu lub błędzie całego badania możesz dostać
[jedno powiadomienie](notifications.md#autoresearch) z przyciskiem **Open run**.
Rozmowa o planie zachowuje zwykłe powiadomienia i może służyć do kilku badań.

Po zakończeniu, zatrzymaniu lub błędzie gateway archiwizuje wątki wykonawcze.
Czeka, aż agent skończy pracę. Nie zamyka rozmowy, w której masz własne
wiadomości, aktywny szkic, harmonogram, odgałęzienie lub wątek poboczny.
Po restarcie sprawdza niedokończone archiwizacje. Przywrócenie wątku przez
właściciela nie uruchamia archiwizacji tego badania po raz drugi.
Transkrypt z archiwum otworzysz przez **Open thread**. Jeśli masz włączone
[automatyczne usuwanie archiwum](threads.md#automatyczne-usuwanie-archiwum),
jego termin dotyczy również tych rozmów. Wyniki badania pozostają w Autoresearch.

## Usuwanie badania

Na komputerze **Stop run** i **Delete run** znajdziesz w menu **Run actions** obok pytania.

1. Otwórz badanie z historii. Jeśli trwa lub jest wstrzymane, wybierz **Stop run**.
   Zatrzymanie kończy badanie na stałe. Zachowuje dotychczasowe wyniki.
2. Poczekaj na zakończenie trwającej pracy i przekazanie maszyn do obsługi puli.
   Jeżeli pozostały wątki poboczne, Canopy zablokuje usunięcie badania.
   Przejrzyj je, zanim zdecydujesz, czy je usunąć.
3. Jeżeli chcesz zatrzymać raport lub pliki, użyj **Export report** i
   [odtwórz potrzebne wersje](#dane-i-artefakty) przed usunięciem.
   Jeśli widzisz tylko podgląd raportu, skopiuj pełny tekst z **Research thread**.
4. Wybierz **Delete run** i potwierdź. Tej operacji nie można cofnąć.

| Co | Co zrobi Canopy |
| --- | --- |
| Wyniki | Usunie przebieg, hipotezy, próby, źródła, przypięcia, raport i cache pomiarów. Pozostawi szablony i inne badania. |
| Rozmowy | Usunie własne wątki wykonawcze razem z transkryptami. Zostawi planistę i rozmowy kontynuowane ręcznie, z aktywnym szkicem, harmonogramem lub odgałęzieniem. Zachowane wątki wykonawcze przestaną należeć do badania. |
| Katalogi Git | Zastosuje [reguły sprzątania worktree](worktrees.md#worktree-autoresearch) właściciela. Domyślnie są wyłączone. Archiwizacja chroni katalog przez 24 godziny. Po usunięciu wątku ochrona czasowa ustaje. Sprzątanie pomija katalogi zmienione, współdzielone i o niepewnym pochodzeniu. Nie usuwa lokalnej gałęzi. |
| Wersje plików | Zleci usunięcie prywatnych kopii niewykorzystywanych przez inne badania. Oryginały w projekcie i kopie odtworzone w workspace pozostaną na dysku. |
| Scenariusz | Zleci usunięcie prywatnego katalogu zadania, w tym punktu kontrolnego i lokalnych wyników. Oryginalny plik scenariusza pozostanie w projekcie. |

Badanie znika z historii po zatwierdzeniu operacji przez gateway. Fizyczne
usuwanie treści wątków i plików może potrwać dłużej. Worker musi być połączony,
mieć **Full access** i obsługiwać `autoresearch_cleanup_v1`. Gateway ponawia
niepotwierdzone zlecenia również po restarcie. Trwałe odłączenie workera może
pozostawić prywatne pliki na tej maszynie. Ponowienie tego samego usunięcia
jest bezpieczne. Spóźniona próba startu z tym samym identyfikatorem nie odtworzy badania.

## Kiedy badanie się kończy

W **Web sources** i **Experiment** Canopy domyślnie planuje trzy rundy. Możesz wpisać np. 10 000. Po wyłączeniu limitu
liczby rund nadal działają inne wybrane warunki i ręczne zatrzymanie.
Bez warunków automatycznych badanie może dalej zużywać czas workera i środki
na modele. Techniczny zakres numeracji kończy się na 2 147 483 647.
Pomiar domyślny ma numer 0 i nie zużywa rundy.

| Warunek | Kiedy działa |
| --- | --- |
| Liczba rund | Po ukończeniu ostatniego pomiaru albo recenzji. |
| Czas w minutach | Od uruchomienia badania, łącznie z pauzami i oczekiwaniem na workera. Gateway sprawdza termin także przy wznowieniu. |
| Budżet modeli w USD | Po osiągnięciu budżetu lub po turze z brakującymi danymi o koszcie. |
| Cel głównej metryki | Gdy dopuszczalny wynik osiągnie lub przekroczy cel we właściwym kierunku. Wystarczy już pomiar domyślny. |
| Liczba rund bez poprawy | Od ostatniego nowego najlepszego dopuszczalnego wyniku albo od początku. Remis, pogorszenie i naruszenie progu nie zerują licznika. |
| Wyczerpanie hipotez | Gdy badacz zgłosi brak obiecujących kierunków, jeśli właściciel włączył tę opcję. |

Cel i brak poprawy dotyczą eksperymentów. Przykładowo możesz zlecić do 10 000 rund,
wymagać czułości co najmniej 0,92 i zakończyć po osiągnięciu macro F1 równego 0,94
albo po 300 rundach bez poprawy. Czas i budżet można ustawić niezależnie.

Gateway sprawdza warunki między krokami. Trwająca tura lub pomiar mogą przekroczyć
limit. Czas i budżet mają pierwszeństwo i kończą pracę bez zlecania kolejnej tury,
także tej piszącej raport. W pozostałych przypadkach automatyczne zakończenie
wyszukiwania prowadzi do syntezy. Ręczne **Stop run** nie zleca syntezy.
Eksport wyników cząstkowych pozostaje dostępny. Dla zbioru z ocenami gateway
może podać zapisane liczby i braki bez uruchamiania kolejnej tury.

Budżet obejmuje raportowane lub szacowane koszty modeli dla zakończonych tur badania,
w tym implementację, recenzje, poprawki, konsultacje doradcy i raport. Nie obejmuje kosztu maszyny
ani zewnętrznych usług evaluatora. Gateway odczytuje liczniki podczas przetwarzania
odpowiedzi. Późniejsze korekty rozliczeń nie zmieniają już zapisanej kwoty.
Brak pełnych danych oznacza niepełny koszt, nawet gdy część kwoty jest znana.

## Jak czytać duże badanie

Podsumowanie pokazuje bieżącą hipotezę i ostatnie wyniki.
W eksperymencie ranking uwzględnia najlepszy dopuszczalny wynik w gałęzi.
W badaniu źródeł na komputerze widać oceny hipotez i liczbę różnych adresów.
Można posortować listę według liczby źródeł. Sama liczba odnośników nie określa jakości dowodów.
Udział czasu pracy workera to suma zarejestrowanych czasów tur i pomiarów podzielona
przez czas od uruchomienia, z pauzami. Nie mierzy obciążenia procesora ani GPU.

Wykres na szerokim zakresie zachowuje lokalne minima i maksima w przedziałach
oraz zaznaczony punkt w widocznym zakresie. Przybliż fragment, aby sprawdzić
poszczególne pomiary. Na komputerze **Set range** pozwala wpisać zakres.

W **Hypotheses** na komputerze wybierz **List**. Wpisz słowa z hipotezy
lub przewidywania albo numer, np. `#311`.
Możesz filtrować według wyniku, zmienić sortowanie i przypiąć próbę.
Przypięcia zapisują się na gatewayu i są dostępne po ponownym wczytaniu na innym
urządzeniu właściciela. **Compare rounds** zestawia także próby z różnych gałęzi.
Różnica w porównaniu zależy od kolejności dwóch wyników. Nie zmienia oceny rundy.

## Mapa badania

**Branch map** pokazuje, z czego wynika każda hipoteza. Punktem wyjścia jest pytanie
badawcze lub pomiar domyślnych ustawień. Agent może wrócić do tego punktu albo
rozwinąć dowolną zakończoną rundę, także odrzuconą. Kilka prób z tym samym punktem
wyjścia tworzy rozgałęzienie. Liczba gałęzi odpowiada liczbie końców ścieżek.
Przy [równoległych pomiarach](#badanie-rozproszone) propozycje z tej samej partii
mogą rozwijać różne gałęzie. Rodzic musi mieć już zakończony pomiar.

Przy wielu próbach mapa pokazuje grupy. Widać ich wielkość, początek i najlepszy
wynik. Rozwiń grupę, żeby przejść do mniejszych grup, a następnie do pojedynczych
prób. Możesz wrócić o poziom lub wyodrębnić wybraną gałąź. Na komputerze
**Show best path** w eksperymencie pokazuje drogę do najlepszego dopuszczalnego
wyniku. W badaniu źródeł **Show path to #…** pokazuje drogę do wybranej rundy.
Długie ścieżki także dzielą się na grupy. Na jednym poziomie szczegółowej mapy
widać do 24 węzłów na komputerze i 12 na telefonie.

Wybierz kartę na mapie, pozycję na liście **Hypotheses** lub punkt wykresu.
Zobaczysz ścieżkę, pełną hipotezę i wynik. Numery w ścieżce i w **Follow-ups**
prowadzą do wcześniejszych i kolejnych prób tej gałęzi. Strzałki w panelu
szczegółów zmieniają rundę w kolejności wykonania. Mapę można przesuwać,
powiększyć lub dopasować do okna. W wąskim oknie przeglądarki szczegóły są pod mapą.
Na iOS i Androidzie otwierają się w osobnym panelu z odnośnikami do powiązanych rund.
W wąskim oknie web i Desktop domyślnie pokazują listę. Przełączenie mapy i listy
oraz powrót z **Setup** zachowują wybraną rundę. Nowe wyniki nie zmieniają
otwartej rundy. Jeśli jest miejsce, także mniejsze karty pokazują początek hipotezy.

Przed pomiarem lub recenzją Canopy zapisuje podany przez agenta punkt wyjścia,
przewidywany wynik (**Prediction**) oraz warunek obalenia hipotezy
(**What would disprove it**). Starsze zapisy mogą nie zawierać tych informacji.
Gdy w całym badaniu brakuje informacji o pochodzeniu prób, otwiera się lista.
Canopy nie łączy prób na podstawie ich kolejności.

## Hipotezy i źródła

Przykładowe pytanie brzmi „Czy skrócenie tygodnia pracy zmniejsza rotację pracowników?
Porównaj badania z grupą kontrolną i sprawdź, czy efekt utrzymuje się po roku”.

W każdej rundzie agent formułuje hipotezę i szuka danych, które mogą ją potwierdzić
lub podważyć. Osobny wątek recenzenta otrzymuje hipotezę,
przewidywanie, warunek obalenia, kontekst wybranej rundy, analizę i odnośniki. Recenzent ma ponownie sprawdzić źródła, poszukać kontrargumentów
i ocenić metodę. Przy projekcie dostaje własny worktree. Recenzent i badacz zachowują
historię swoich wątków między rundami. Podsumowanie wraca do badacza.

Ocena może brzmieć **Supported**, **Contradicted** lub **Uncertain**. Badacz i recenzent
mogą podać dowolną liczbę adresów HTTP(S) w ramach odpowiedzi. Każdy adres po
normalizacji może mieć do 1500 znaków i nie może zawierać danych logowania.
Brak odnośnika po dowolnej stronie wymusza
**Uncertain**. Gateway sprawdza format adresów. Dostęp do stron zależy od narzędzi
agenta, a ocena recenzenta może być błędna. Przed podjęciem decyzji sprawdź
publikacje, daty i zakres wniosków. Gdy agent pomyli format odpowiedzi, Canopy
prosi raz o poprawę. Pasek podsumowania pokazuje rozkład ocen. Liczba źródeł
obejmuje różne adresy URL ze wszystkich rund, po połączeniu list obu wątków.

Cała odpowiedź w rundzie może mieć do 131 072 jednostek UTF-16. Analiza, uzasadnienie
oceny i lista źródeł nie mają osobnych limitów długości. Gateway zapisuje je w całości.
Recenzent dostaje do 64 000 znaków analizy i odnośników z bieżącej próby,
a implementer eksperymentu do 24 000.
Jeśli materiał jest dłuższy, gateway zaznacza skróty w wiadomości, zachowuje kolejność
i przekazuje tylko całe adresy. Recenzent ma traktować pominięte źródła jako niesprawdzone.

## Zbiór z ocenami

W **Web sources** opisz, co chcesz otrzymać i kto będzie z tego korzystał.
Jeśli zlecasz poradnik lub zestaw dokumentów, planista ma zachować ten cel
i rozpisać pracę od pierwszej rundy. Przy pytaniu o samą wykonalność
możesz poprosić wyłącznie o ocenę dowodów. Modele mogą pomylić intencję.
Sprawdź propozycję przed startem.

Dla katalogu, listy lub bazy wiedzy wybierz **Set item target** przy pytaniu.
Wpisz minimalną liczbę różnych pozycji i opcjonalnie odsetek pozycji, które
mają przejść recenzję. Na przykład dla 100 technik i 90% akceptacji wprowadź
odpowiednio `100` i `90`. Wybierz cel ponownie, żeby go zmienić lub usunąć przez
**Remove target**. Nie zmienia to limitu rund. Jeśli propozycja planisty obniża,
podnosi lub usuwa dotychczasowy cel, Canopy ostrzega o zmianie przed jej przyjęciem.

Canopy zapisuje cel w pierwszym wierszu **Research instructions**. Planista też
może zaproponować ten wiersz. W propozycji i podsumowaniu Canopy pokazuje
rozpoznany cel osobno. Pełny tekst z pierwszym wierszem pozostaje w edytorze.
W Web i Desktop przycisk kopiowania instrukcji w podglądzie zachowuje również cel.

```text
Deliverables v1: 100 / 90%
Przygotuj dla realizatora 100 różnych technik. Dla każdej opisz cel, warunki,
wykonanie, zamienniki, źródła i sposób sprawdzenia wyniku. Dodaj przewodnik wyboru.
Oceń kompletność, wiarygodność i wykonalność każdej techniki.
```

W tym przykładzie do minimum 100 liczą się różne pozycje. Co najmniej 90% całego
zbioru po usunięciu duplikatów ma przejść recenzję. Dla 108 pozycji potrzeba 98
akceptacji. Zapis `Deliverables v1: 20` określa tylko minimum liczby pozycji.
Obie wersje wymagają recenzji. Procent dotyczy ocen pozycji. Nie opisuje jakości
modelu, skuteczności zabiegu ani pewności hipotezy. Usunięcie pierwszego wiersza
przed startem wyłącza ewidencję. Starsze badania nie otrzymują ocen wstecz.

1. Badacz umieszcza gotową część materiału na końcu sekcji `Analysis`.
   Nagłówek `### Item bass01 [1] Separacja basu` wskazuje identyfikator, źródło
   z listy badacza i tytuł. Pod nim znajduje się pełna treść. Dla takiej rundy
   gateway wymaga zmieszczenia analizy z adresami w 64 000 znaków. Gdy treść
   jest dłuższa, prosi o mniejszą partię do recenzji w całości.
2. Recenzent ocenia hipotezę i osobno wpisuje w `## Checks` po jednym wierszu
   na pozycję, np. `- bass01: pass [1] Źródło potwierdza procedurę.`
   Numer dotyczy jego własnej listy. Gateway przelicza go przy łączeniu list.
   Dostępne oceny to `pass`, `revise`, `duplicate` i `unverified`.
   Brak źródła po dowolnej stronie (`[0]`) wyklucza akceptację.
   Po jednej próbie poprawy pominięte oceny zostają jako `unverified`.
   Błędne identyfikatory lub powtórzone oceny nadal powodują błąd formatu.
3. Ten sam identyfikator w kolejnej rundzie zastępuje wcześniejszą kartę.
   Jej ocena zaczyna się od `pending`. Zmiana treści wymaga ponownej recenzji.
   Gateway pomija duplikaty wskazane przez recenzenta oraz powtórzone tytuły
   lub treści po normalizacji pisowni i białych znaków. Rozpoznanie podobieństwa
   znaczeń zależy od recenzenta. Pozycje do poprawy i bez oceny pozostają
   w mianowniku. Samo poparcie hipotezy nie daje akceptacji pozycji.
4. Gateway wylicza wynik z zapisanych kart i przekazuje go badaczowi między
   rundami. Skrót spisu w wiadomości ma do 9600 znaków. Na końcu gateway dodaje
   wynik liczbowy do raportu, również gdy badanie skończyło się bez syntezy.
   Stan **Completed** informuje o zakończeniu przebiegu. Osiągnięcie progów
   liczbowych nie gwarantuje prawdziwości ustaleń ani pokrycia wszystkich tematów.
   Zbiór korzysta ze zwykłych limitów badania.

## Pakiet dokumentów

W Web i Desktop otwórz badanie **Web sources** i wybierz **Run actions → Export documents (ZIP)**.
Możesz pobrać również starsze, przerwane i trwające badania. Eksport odczytuje
zapisane rundy strona po stronie. Nie uruchamia agentów, nie otwiera odnośników
i nie zmienia plików projektu. W przeglądarce bez bezpośredniego zapisu do pliku
przed pobraniem musi powstać całe archiwum. Możesz użyć **Cancel export**.

| Plik lub katalog | Zawartość |
| --- | --- |
| `README.md` | Cel, instrukcje, stan, spis rund i odnośniki. Dla zbioru z ocenami również aktualne wersje kart, ich statusy i brakujące liczby. |
| `report.md` | Zapisany raport, jego podgląd albo podsumowanie liczbowe, jeśli jest dostępne. |
| `materials/` | Pełne analizy z numerowanymi listami źródeł każdej rundy. |
| `reviews/` | Hipotezy, przewidywania, oceny i zastrzeżenia do poszczególnych rund. |
| `items/` | Osobne pliki wszystkich wersji kart w badaniach z ewidencją. Aktualną wersję wskazuje indeks. |
| `sources.md` | Lista różnych adresów, jeśli zapisano źródła. Numeracja odwołań dotyczy danej rundy. |

W starszych badaniach szukaj materiałów w `materials/`. Pełna analiza może zawierać
przykłady pominięte w raporcie. Pakiet nie odtwarza brakujących ocen ani treści,
których nie zapisano. Przed przekazaniem archiwum sprawdź instrukcje, nazwy
projektu i workera oraz treść materiałów.

## Raport końcowy

W **Web sources** i **Experiment** agent pisze raport w Markdown. Gateway zapisuje go
w wynikach i umieszcza w eksporcie. Jeśli raport jest pusty albo zawiera surowy JSON,
agent dostaje powód odrzucenia i jedną próbę poprawy.

Pierwsza strona synchronizacji mieści raport do 1 MiB po zakodowaniu tekstu jako ciągu
JSON w UTF-8. Przy większym raporcie badanie kończy się bez dodatkowej tury. Wyniki
i eksport zawierają oznaczony fragment. Pełny tekst znajdziesz w **Research thread**.
Skopiuj go przed usunięciem wątku lub upływem okresu przechowywania archiwum.
W **Scenario file** obowiązuje limit 1 MiB dla całej odpowiedzi programu przekazanej przez workera.

## Pamięć badacza

Badacz może wrócić do dowolnej ukończonej rundy. W każdej turze gateway buduje
skrót historii do 24 000 znaków. Zachowuje ostatnie próby, punkt odniesienia
i najlepszy dopuszczalny pomiar. Dla wcześniejszych okresów rezerwuje do 9600 znaków
na zestawienia wyników, przykłady niepowodzeń i hipotezy bez kontynuacji.
Im starsze wyniki, tym szerszy okres obejmuje podsumowanie. Limit dotyczy historii
w dodawanej wiadomości, a nie całej sesji modelu.

Do propozycji badacz może dodać nagłówek **Search**, a pod nim frazę do 120 znaków
lub numer, np. `#123`. W następnej turze otrzyma do trzech wcześniejszych wyników.
Przy frazie gateway sprawdza także analizy, warunki obalenia i dowody.
Takie wyszukiwanie może wymagać odczytu całej historii tekstowej.
Gdy właściciel pozwolił zakończyć badanie po wyczerpaniu hipotez, badacz może
zamiast propozycji wysłać wyłącznie nagłówek `## Exhausted` i w kolejnym wierszu `Yes`.

## Eksperyment z pomiarem

Evaluator to wybrany przez właściciela skrypt w projekcie. Worker najpierw uruchamia
go z ustawieniami początkowymi na commicie ustalonym przy walidacji. Ten pomiar
stanowi punkt odniesienia (**Baseline**). W każdej rundzie agent opisuje hipotezę
i proponuje parametry lub zmiany plików. Worker przygotowuje czystą kopię tego samego commitu,
uruchamia ten sam evaluator i zwraca pomiar. Wynik oblicza skrypt. Zmiany plików
w wątku badacza nie zmieniają mierzonej wersji.

Wybierz główną metrykę i kierunek optymalizacji. Opcjonalnie wymagaj minimalnej lub
maksymalnej wartości drugiej metryki. Gateway pomija wyniki poza tym limitem
przy wyborze zwycięzcy, także dla ustawień domyślnych. Pierwszy dopuszczalny wynik
wyznacza punkt porównania. Później wygrywa ścisła poprawa spełniająca ustawiony próg. Wykres pozwala
przeglądać kolejne wartości myszą, dotykiem i strzałkami. Runda 0 to punkt odniesienia.

**Best eligible** to najlepszy wynik w całym badaniu spełniający ograniczenia.
Jeśli lepszy odczyt narusza limit, **Best observed** pokazuje go osobno.
Wybór innej metryki nad wykresem zmienia wartości na wykresie, mapie i liście.
Oceny prób nadal dotyczą głównej metryki i warunku dopuszczenia.

Przykładowo runda 4 może rozwijać rundę 1. Wtedy dziedziczy jej parametry
i wprowadza własne zmiany. Panel pokazuje wyniki obu rund, różnice obliczone jako
wynik rundy 4 minus wynik rundy 1 oraz zmienione i zachowane parametry.
Jeśli runda 2 uzyskała lepszy dopuszczalny wynik, poprawa względem rundy 1
nie wystarczy do objęcia prowadzenia. Cache jest wspólny dla wszystkich gałęzi.
W [próbach równoległych](#badanie-rozproszone) liczy się kolejność numerów rund.

### Role i strategia

Przy ręcznym wyborze w **Agent roles** ustawisz wysiłek modelu i opcjonalnie osobny model oraz wysiłek
dla recenzenta źródeł lub implementera. Modele pochodzą z tego samego profilu
na wybranym workerze. Puste pola oznaczają ustawienia badacza.
**Use a separate implementer** rozdziela propozycję na dwie tury. Badacz wybiera
rodzica i hipotezę. Implementer w osobnym worktree przygotowuje zmiany. Dopiero wtedy
worker uruchamia pomiar. Błędny format odpowiedzi daje agentowi jedną próbę poprawki.

W **Advanced options** włącz **Choose agents automatically**, aby przy walidacji
dobrać drugiego agenta z katalogu na głównym workerze. Zachowujesz wybrany model
i wysiłek badacza. W **Experiment** Canopy przydziela implementera i preferuje
modele do programowania. W **Web sources** szuka recenzenta od innego dostawcy.
Może użyć innego dostępnego profilu. Jeśli brakuje alternatywy, drugi agent
pracuje w osobnym wątku na tym samym modelu. Przed startem sprawdź role, modele
i uzasadnienie wyboru. Zmiana dostępności może wymagać ponownej walidacji.
Planista może doradzić dobór ról i maszyn. Właściciel włącza te opcje.

Przy strategii **Automatic** agent wybiera podejście w każdej rundzie. Można też
wskazać stałą strategię. Nazwy odpowiadają instrukcjom dla agenta.

| Strategia | Zadanie |
| --- | --- |
| Explore, Exploit | Zbadaj nowy kierunek lub popraw silny wynik. |
| Backtrack, Replicate | Wróć do wcześniejszego rozwidlenia lub powtórz próbę bez zmian agenta. |
| Falsify, Ablate | Szukaj kontrprzykładu lub sprawdź wpływ usunięcia składnika. |
| Optimize | Zawęź wybór na podstawie pomiarów. |
| Merge, Ensemble | Połącz obserwacje lub predykcje. Próba ma jednego zapisanego rodzica. |

### Parametry, etapy i wybór wyniku

- **Evaluator arguments** przekazuje po jednym argumencie z każdego wiersza,
  bez interpretacji powłoki. **Parameter sweep** w postaci `depth = 2, 4, 8`
  nadaje kolejno wartości, wraca do pierwszej po wyczerpaniu listy i zastępuje
  propozycję agenta dla tego pola, także podczas replikacji. Limit to 128 liczb.
- **Screening stages** przyjmuje do sześciu wierszy w rodzaju `quick 0.1 0.6`.
  Liczba 0,1 wskazuje część budżetu przekazaną skryptowi, a 0,6 to opcjonalny
  próg głównej metryki. Ułamki muszą rosnąć i być mniejsze od 1. Skrypt odpowiada
  za wykorzystanie tej informacji. Canopy dodaje końcowy etap `full`.
- **Repetitions** ustawia od 1 do 16 pomiarów na etap. Etapy używają tej samej
  sekwencji ziaren. O ocenie decyduje średnia arytmetyczna z etapu końcowego.
  Gorsza średnia od progu etapu przerywa próbę przed pełnym pomiarem. Wyniki
  częściowe widać w szczegółach, poza rankingiem. Pomiar bazowy przechodzi wszystkie etapy.
- **Minimum improvement** ustala najmniejszą bezwzględną poprawę potrzebną
  do zmiany lidera. **Additional limits** przyjmuje do 16 warunków, np. `recall >= 0.95`
  i `memory <= 1024` w osobnych wierszach. Każdy warunek musi być spełniony.
- **Other metrics to optimize** przyjmuje do 8 celów, po jednym na wiersz,
  np. `latency min`. **Pareto frontier** pokazuje dopuszczalne próby, dla których
  nie ma innej co najmniej równie dobrej we wszystkich celach i lepszej w którymś
  z nich. Dla identycznych wartości zostaje wcześniejsza runda. O wyborze lidera
  nadal decyduje metryka główna.

### Odpowiedź agenta

Agent odpowiada w Markdown. Pod nagłówkiem **Parent** podaje numer ukończonej
rundy albo 0 dla ustawień domyślnych lub pytania badawczego. Jeśli w odpowiedzi
brakuje nagłówka, gateway przyjmuje 0. Sekcje **Prediction** i **Falsification**
mieszczą po 400 znaków. Gateway obsługuje też wcześniejsze odpowiedzi bez tych sekcji.

W trybie **Experiment** agent przekazuje pod **Parameters** tylko zmiany.
Zapis `- depth: 4` ustawia wartość, a `- reset depth` usuwa odziedziczone pole,
przywracając domyślne zachowanie skryptu. Limity 64 pól i 16 KiB obowiązują po
połączeniu ustawień. Nie można powtórzyć pola ani usunąć nieistniejącej wartości.
Gateway odrzuca też segmenty nazw `__proto__`, `constructor` i `prototype`.

### Zmiany kodu

W **Files the agent can change** wpisz względne ścieżki plików lub katalogów,
po jednej na wiersz, np. `src/classifier.py`. Ścieżki są dosłowne, bez globów
i przechodzenia do katalogu nadrzędnego. **Protected files** wyłącza wskazane
pliki oraz podkatalogi. Każda lista mieści do 32 ścieżek. Evaluator jest zawsze
chroniony. Agent zwraca sekcje `## File src/classifier.py` z pełną nową treścią
w blokach kodu. Pusty wiersz przed zamknięciem bloku zachowuje końcowy znak
nowego wiersza. Propozycja z odziedziczonymi plikami mieści do 32 plików
i 64 KiB tekstu UTF-8. Worker nakłada je wyłącznie na tymczasową migawkę.
Porównanie pokazuje różnice między zapisanymi wersjami. Jeżeli w historii
nie ma poprzedniej treści, panel pokazuje nową wersję.

Wszystkie pomiary z edytowalnymi ścieżkami, także bazowy, wymagają **Container image**.
Worker korzysta z lokalnego obrazu Linux bez zadeklarowanych wolumenów. Obraz musi
zawierać interpreter i zależności. Podaj obraz ze skrótem, jeżeli wersja ma być
niezmienna między próbami. Worker nie pobiera obrazu ani nie przechodzi na hosta
w razie błędu. Kontener działa bez sieci, bez uprawnień roota, z projektem tylko do
odczytu. Ma limit 1 CPU, 2 GiB RAM i 128 procesów. Skrypt zapisuje metryki i cache
bezpośrednio do przygotowanych plików, bez podmiany pliku przez zmianę nazwy.
Tymczasowy katalog artefaktów ma 64 MiB. [Wskazane pliki wynikowe](#dane-i-artefakty) mają osobne limity.

Kod agenta może czytać dane udostępnione w kontenerze oraz wpływać na działanie
programu, który go importuje. Lista ścieżek chroni zawartość plików. Nie zapewnia
tajności danych walidacyjnych ani odporności skryptu na manipulację. Projektuj
pomiar tak, by zaufany kod sam obliczał metryki, i osobno sprawdź zwycięzcę.
Wątki agentów działają w zwykłych worktree z uprawnieniami narzędzi Canopy.

### Przykładowe pomiary

| Zastosowanie | Co proponuje agent | Co sprawdza evaluator |
| --- | --- | --- |
| Klasyfikacja materiałów | Wagi klas i próg decyzji | Maksymalizuje macro F1 na stałym zbiorze walidacyjnym. Zlicza poprawione i zepsute klasyfikacje oraz pilnuje minimalnej czułości. |
| Optymalizacja kodu | Rozmiar partii lub jeden z dopuszczonych algorytmów | Porównuje wynik z implementacją referencyjną i mierzy medianę czasu po rozgrzewce. |
| SQL | Wariant zapytania lub indeksu | Na izolowanej kopii danych sprawdza zgodność wyników i czas. Ogranicza uprawnienia, czas i zasoby po stronie bazy. |

Skrypt określa obsługiwane parametry i sposób ich sprawdzania. Agent może przekazać
wielowierszowy tekst, np. propozycję SQL. Do testów kodu i SQL stosuj listę
dozwolonych wariantów lub własną izolację wykonania. Nie uruchamiaj wygenerowanego
tekstu bezpośrednio w powłoce ani w produkcyjnej bazie. Canopy nie wdraża zwycięzcy.

### Przykład w Pythonie

Zapisz poniższy plik jako `experiments/evaluate.py` i dodaj go do commitu.
Wybierz metrykę `bytes` i **Lower is better**, ustaw `correct` na **At least** 1.
Zapytaj „Który poziom kompresji daje najmniejszy plik przy bezbłędnym odtworzeniu danych?”.
Przykład korzysta wyłącznie z biblioteki standardowej.

```python
import json
import os
import zlib
from pathlib import Path

params = json.loads(Path(os.environ["AUTORESEARCH_CANDIDATE_PATH"]).read_text())
level = params.get("level", 1)
if set(params) - {"level"} or type(level) is not int or not 0 <= level <= 9:
    raise ValueError("Choose an integer compression level from 0 to 9.")

data = b"Canopy research sample\n" * 10000
packed = zlib.compress(data, level)
metrics = dict(bytes=len(packed), correct=int(zlib.decompress(packed) == data))
result = dict(metrics=metrics, evidence=f"Compressed {len(data)} bytes at level {level}.")
Path(os.environ["AUTORESEARCH_METRICS_PATH"]).write_text(json.dumps(result), encoding="utf-8")
```

### Umowa z workerem

Worker uruchamia `.py` przez `python3`, `.js` przez `node`, a `.ts` przez `bun`.
Ścieżka jest względna wobec katalogu głównego repozytorium. Interpreter i zależności
trzeba przygotować na workerze. Katalog roboczy zawiera zapisane w Git pliki
bez katalogu `.git`. Worker nie pobiera zawartości Git LFS. Migawka mieści do
512 MiB, 16 MiB na plik, 100 000 wpisów i 8 MiB manifestu. Linki symboliczne,
submoduły i nieprzenośne nazwy powodują odrzucenie migawki.

| Zmienna środowiskowa | Zastosowanie |
| --- | --- |
| `AUTORESEARCH_CANDIDATE_PATH` | Plik wejściowy JSON do 16 KiB. Dla domyślnego punktu odniesienia zawiera pusty obiekt. Agent proponuje do 64 nazwanych wartości liczbowych, logicznych lub tekstowych. |
| `AUTORESEARCH_METRICS_PATH` | Wymagany wynik w pliku JSON UTF-8 do 64 KiB. Pole `metrics` zawiera 1–32 skończone liczby, w tym każdą wskazaną metrykę. Opcjonalne `evidence` to czytelny opis do 8 KiB. |
| `AUTORESEARCH_SEED` | Ziarno początkowe powiększone o numer powtórzenia od zera. To skrypt odpowiada za jego użycie. |
| `AUTORESEARCH_EXPERIMENT_ID` | Identyfikator próby wspólny dla jej etapów i powtórzeń. |
| `AUTORESEARCH_STAGE`, `AUTORESEARCH_BUDGET_RATIO`, `AUTORESEARCH_REPETITION` | Nazwa etapu, ułamek budżetu i numer powtórzenia od zera. Domyślne wartości to `full`, `1`, `0`. |
| `AUTORESEARCH_DATA_DIR` | Katalog z prywatną kopią wskazanych plików wejściowych. W kontenerze tylko do odczytu. |
| `AUTORESEARCH_ARTIFACT_DIR` | Katalog tymczasowy. Przed usunięciem worker zachowuje wskazane pliki z ostatniego powtórzenia pełnego etapu. |
| `AUTORESEARCH_CACHE_PATH` | Opcjonalny plik do odczytu i zapisu po włączeniu cache. Na początku może nie istnieć. |

Nazwy metryk i parametrów zaczynają się literą ASCII, mają do 64 znaków i mogą
zawierać litery ASCII, cyfry, kropki, myślniki i podkreślenia. Limit 5–1800 sekund na każde wywołanie
obejmuje oczekiwanie na zasoby i przygotowanie migawki. Czas na liście wyników
obejmuje wykonanie evaluatora. Worker nie przekazuje wyjścia konsoli.

**Zaufanie do skryptu.** Pomiary wymagają workera z włączonym **Full access**.
Bez obrazu kontenera evaluator działa jako użytkownik systemowy workera bez kolejnego pytania o zgodę.
Ma ograniczone środowisko procesu i prywatny katalog domowy, ale zachowuje dostęp
do plików i sieci przysługujący temu użytkownikowi. Nie ma izolacji systemowej
ani limitu miejsca na dysku. Sprawdź commit, skrypt, zależności i obsługę wejścia.
Do izolacji użyj oddzielnego środowiska. Nie umieszczaj sekretów w pytaniu,
parametrach, wynikach, adresach ani cache.

## Scenariusz v2

Ta metoda pozwala użyć gotowego pliku z własnym sterowaniem kampanią, agentami,
strategiami, środowiskiem i oceną. Przykładowo to zewnętrzny silnik może prowadzić
adaptacyjne wyszukiwanie, równoległe próby, ASHA, statystyczne porównania
i pracę z ukrytym zbiorem testowym. Włączone funkcje i ich zachowanie zależą od
programu na workerze. Canopy nie tłumaczy tych ustawień na opcje natywnej pętli.

1. Na zaufanym workerze z **Full access** zainstaluj program poza projektem.
   Ustaw [`CANOPY_RESEARCH_RUNNER`](worker-config.md) na bezwzględną ścieżkę
   do pliku wykonywalnego i uruchom ponownie workera. Skonfiguruj lokalne logowanie
   i wymagane środowiska. Canopy nie instaluje programu ani nie przekazuje kluczy
   z gatewaya. Program ma dostęp do konta użytkownika, katalogu domowego i sieci.
2. Wybierz **Scenario file**, istniejący workspace i ścieżkę do pliku `.json`
   względem tego workspace’u. Plik w wersji 2 musi mieć do 2 MiB i być dostępny
   bez linków. Podaj pytanie opisujące badanie. Model wybrany w Canopy służy do
   rozmowy. Modele, polecenia, uprawnienia wykonania i limity przebiegu określa plik.
   Sprawdź również zależności, dane, koszty, ścieżki i ewentualne zdalne usługi.
   Obowiązuje stan lokalnych plików wskazanych przez scenariusz, także poza Git.
3. Po potwierdzeniu zaufania **Validate setup** wywołuje `validate` na prywatnej
   kopii. Gateway otrzymuje podsumowanie i skrót zawartości. **Start scenario**
   wymaga tego samego pliku. Zmiana treści wymaga nowej walidacji. Skrót obejmuje
   konfigurację, bez zależności i zawartości katalogu źródłowego.
4. Worker uruchamia `run` z opcją `--no-ui`. Zapisuje osobny katalog wyników
   w `autoresearch` w katalogu danych workera. Program musi obsługiwać `validate`,
   `run`, `pause`, `resume`, `stop`, `enqueue` oraz format stanu w wersji 6.
   `resume` również dostaje `--no-ui`. Pauza i dodawanie hipotez wymagają
   zapisanego punktu odniesienia. Zatrzymanie działa już w trakcie własnego
   pomiaru bazowego. Polecenia mogą odnieść skutek dopiero po zakończeniu kroku.

Gateway importuje pomiary, rodziców, strategie, oceny, wybrane parametry,
koszty i skrót wyników. Odczytuje do 64 prób lub 512 KiB na porcję.
Pełny raport programu, transkrypcje, pliki i diagnostyka zostają na workerze.
Pojedynczy plik stanu mieści do 128 MiB. To ograniczenie ma znaczenie
przy długich kampaniach z dużymi zapisami. Rozłączenie przerywa proces
zarządzany przez workera. Wznowienie z dostępnego punktu kontrolnego wymaga
**Resume** (na telefonie **Resume run**) na tym samym workerze. Usunięcie maszyny może uniemożliwić wznowienie.
Przed jej usunięciem zabezpiecz lokalne wyniki, których chcesz dalej używać.

## Badanie rozproszone

Wybierz **New run → Experiment**. Przykładowo możesz porównać klasyfikatory
materiałów na trzech maszynach. Badacz i opcjonalny implementer pracują na głównym
workerze. Pozostałe maszyny wykonują pomiary niezależnych propozycji.

1. Wybierz projekt Git i główny workspace. Na komputerze włącz **Workers and files →
   Add workers or save files**, na telefonie **Set up workers and files**.
2. Dodaj workery tego projektu na tym samym gatewayu lub wybierz jedną pulę.
   Łącznie z głównym workerem możesz użyć do ośmiu maszyn. Na każdej przygotuj
   ten sam commit, zależności evaluatora i ewentualny obraz kontenera. Potrzebny
   jest aktualny worker z **Full access**. Do plików lub puli wybierz stały
   główny workspace. Do pomiarów wydajności używaj porównywalnego sprzętu.
3. Dla trzech workerów ustaw **Parallel trials** na 3. W **Input files** wpisz
   `data/materials-v3.parquet`, a jako plik wynikowy `models/classifier.bin`.
   Wpisuj po jednej względnej ścieżce do pliku w wierszu. Możesz też zachować
   wersje plików dla pojedynczego workera.
4. Sprawdź zaufanie do skryptu, workerów i puli. **Validate setup** zapisuje
   wersje wejść na głównym workerze. Mogą pochodzić spoza Git, także z lokalnych
   niezapisanych zmian. Usuń z nich sekrety. Sprawdź commit, listę maszyn, rozmiary,
   skróty plików i ewentualne koszty. **Start experiment** ponownie sprawdza
   ustawienia i pliki. Zmiana zawartości wymaga ponownej walidacji.
5. Otwórz **Infrastructure** na komputerze lub **Workers** na telefonie. Wybierz
   rundę na karcie maszyny, żeby przejść do hipotezy, pomiarów i zapisanych plików.
   Karty rozróżniają dane przesłane i ponownie użyte. Raport Markdown zawiera
   też przydział ról i wersje plików.

### Kolejność pomiarów

Główny worker mierzy punkt odniesienia. Badacz przygotowuje kolejne propozycje
po jednej, aż zbierze partię. Gateway rozdziela je po jednej na dostępnego workera,
zaczynając od maszyn z najmniejszą liczbą ukończonych prób. Przy remisie pierwszeństwo
mają maszyny zamówione dla badania. Etapy i powtórzenia
jednej próby zostają na tej samej maszynie. Wyniki mogą wracać w dowolnej kolejności.
Gateway porównuje je według numerów rund po zebraniu partii. Dopiero wtedy badacz
poznaje wyniki i może rozwinąć nowe gałęzie. Aby każda propozycja uwzględniała
poprzedni wynik, ustaw jedną próbę równoległą.

Cel i liczbę rund bez poprawy gateway sprawdza po partii. Limit czasu i budżet
modeli mogą zakończyć badanie wcześniej. Pauza pozwala dokończyć przyjętą partię.
Gateway zapisuje postęp każdej próby. Przerwane kopiowanie wznawia po połączeniu
od fragmentu zapisanego u odbiorcy. Utrata potwierdzenia samego pomiaru kończy
badanie błędem. Sprawdź stan skryptu na workerze przed kolejnym uruchomieniem.

### Maszyny z puli

Wybierz włączoną [pulę](worker-pools.md) dostępną dla projektu, liczbę maszyn
i limit szacowanego kosztu obliczeń w USD. Liczba maszyn z puli musi się mieścić
w liczbie prób równoległych i w ustawionym limicie rund. Limit kosztu musi pokryć
liczbę maszyn pomnożoną przez stawkę godzinową i pełny czas życia maszyny w godzinach.
To wyliczenie zależy od konfiguracji. Przy braku stawki nie chroni przed naliczeniem
opłat. Transfer i przechowywanie mogą kosztować dodatkowo. Modele mają osobny budżet.

Główny workspace musi obsługiwać kopiowanie i mieć sprawdzony commit jako Git HEAD.
Start zezwala na przekazanie kopii commitu, wybranych wejść i skonfigurowanych
dla puli poświadczeń agentów zaufanym maszynom. Gateway zamawia stałą liczbę
workerów, gdy ma już propozycje do pomiaru. Czeka na gotowość puli i sprawdza
środowiska. Limity czasu życia puli działają również podczas pauzy. Po zakończeniu
gateway przekazuje do zatrzymania tylko maszyny zamówione dla tego przebiegu.
**Released** oznacza przekazanie do obsługi przez pulę. Dostawca może później
potwierdzić zatrzymanie lub usunięcie.

### Dane i artefakty

Możesz wskazać do 16 wejść i 16 wyjść po maksymalnie 16 GiB na plik. Ścieżki
wejściowe liczą się od głównego workspace’u, a wyjściowe od katalogu artefaktów.
Canopy przenosi zawartość binarną bez konwersji. Odczyt tabeli Parquet i zapis
modelu należą do skryptu. Przykładowy fragment evaluatora w Pythonie korzysta
z funkcji projektu `train` zwracającej gotowe bajty modelu.

```python
import os
from pathlib import Path
import pandas as pd

data = Path(os.environ["AUTORESEARCH_DATA_DIR"]) / "data/materials-v3.parquet"
target = Path(os.environ["AUTORESEARCH_ARTIFACT_DIR"]) / "models/classifier.bin"
target.parent.mkdir(parents=True, exist_ok=True)
target.write_bytes(train(pd.read_parquet(data)))
```

Skrypt nadal musi [zapisać metryki](#umowa-z-workerem). Każde wywołanie dostaje
osobną kopię wejść. Worker zbiera tylko wskazane pliki, które powstały w ostatnim
powtórzeniu etapu `full`. W Dockerze zapisuj je bezpośrednio do przygotowanych
plików. Podmiana przez przeniesienie pliku tymczasowego nie zadziała. Pozostałe
pliki robocze kontenera nadal mają do dyspozycji 64 MiB.

Wersję określa skrót SHA-256. Worker ponownie wykorzystuje identyczny plik
w tym samym projekcie. Brakujące dane przechodzą przez gateway porcjami do
512 KiB. Wyjścia wracają na główną maszynę przed zatwierdzeniem próby. W bazie
gatewaya zostają rozmiary, ścieżki, skróty i powiązania z rundami. Zawartość
pozostaje na dyskach workerów. Magazyn zachowuje wersje do [usunięcia badania](#usuwanie-badania).
Nie zwalnia miejsca na podstawie wieku plików.
Zaplanuj miejsce i kopię zapasową na głównym workerze, zwłaszcza dla tysięcy rund.

**Use as inputs** otwiera nową konfigurację z zapisanymi wejściami lub wyjściami
wybranej próby. Wymaga tego samego właściciela, projektu i głównego workera.
**Restore files** odtwarza wersje w nowym katalogu `.canopy-research/<UUID>/`
w głównym workspace. Na telefonie służą do tego **Restore inputs** i **Restore outputs**.
Błąd w trakcie odtwarzania może pozostawić już skopiowane pliki w nowym katalogu.

## Worker, dane i wyniki

Dla natywnych badań w projekcie przycisk **Request worker** otwiera okno [puli](worker-pools.md).
Wybierz źródło projektu, sprawdź warunki i koszt, a następnie potwierdź przydział.
Przy kopiowaniu z workera Canopy pomija lokalne zmiany. Po przygotowaniu maszyny
wybierz dostępny model i rozpocznij badanie. Aktywny przebieg chroni maszynę przed
automatycznym zwolnieniem z powodu bezczynności. Limity czasu i kosztów puli nadal
obowiązują. Po pracy o zatrzymaniu, usunięciu i przeniesieniu wątków decydują
[reguły odzyskiwania](worker-pool-recovery.md).

Włącz **Reuse a cache between trials**, aby gateway zachowywał jeden plik do
256 KiB i przekazywał go do kolejnego pomiaru. Próby jednej partii zaczynają z tym
samym cache. Do następnej partii przechodzi cache próby o najwyższym numerze. **Starting cache** pozwala rozpocząć
kolejne badanie na innym workerze z cache dla tego samego projektu, ścieżki
evaluatora, argumentów, obrazu kontenera i ziarna. Docelowy worker musi mieć commit zapisany przy wyniku.
Skrypt odpowiada za zgodność danych i środowiska. Do dużych zbiorów oraz wag modeli
użyj [wersjonowanych plików](#dane-i-artefakty). Samo [kopiowanie workspace’u](workspace-copy.md)
nie zmienia zawartości migawki Git używanej przez evaluator.

W pętli Canopy **Pause** wstrzymuje kolejne kroki. **Resume** wznawia pracę.
Na iOS i Androidzie odpowiadają im **Pause run** i **Resume run**.
**Stop run** trwale kończy przebieg. Bieżący krok może się zakończyć po pauzie
lub zatrzymaniu. Po zatrzymaniu spóźniony wynik nie zmienia przebiegu.
Po restarcie gateway odczytuje dokładną turę agenta. Jeśli utracił potwierdzenie
pomiaru, kończy badanie błędem bez powtarzania operacji o nieznanych skutkach.
Rozłączenie workera przerywa evaluator. Pauza pozwala dokończyć przyjętą próbę. Zatrzymanie blokuje dalsze powtórzenia i etapy.

Historia pokazuje po 50 badań na stronie. W szerokim oknie lista **Runs** grupuje
badania na bieżącej stronie według stanu. **Needs you** wyróżnia badania, których
wątki czekają na odpowiedź. **Respond in thread** otwiera właściwy wątek.
W wąskim oknie wybierz **Recent runs**. Przy wyborze
początkowego cache również można sięgnąć do starszych badań.
Odnośnik `/autoresearch?run=<id>` otwiera też starszy wynik. Metryki, raport i cache do 256 KiB
pozostają w bazie gatewaya po usunięciu workera lub wątku. Fizyczne usunięcie
projektu z bazy usuwa jego badania.
