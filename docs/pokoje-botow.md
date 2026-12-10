# Grupy botów

Status (2026-12-07, kod źródłowy). W zwykłej wiadomości grupowej (**Group message**) w grupie z co najmniej dwoma botami uczestnicy mogą prosić inne boty w tej grupie o odpowiedź po opublikowaniu własnej wiadomości (`request_room_reply`). Kolejne odpowiedzi botów działają po zakończeniu rundy początkowej, po jednej naraz w ramach danej dyskusji, widzą najnowsze wpisy do chwili podjęcia zadania i mieszczą się w limicie dodatkowych tur ustawianym w **Message options** (domyślnie 8, zakres 0–24). Wymaga to workera z obsługą `bot_room_replies_v1`; starsze workery realizują zwykłe niezależne odpowiedzi.

Status (2026-12-06, kod źródłowy). W webie i Desktopie pole wiadomości w grupie ma tę samą wysokość i rozwija się tak samo jak w prywatnym czacie z botem. Przycisk **Message options** otwiera ustawienia wiadomości do grupy.

Status (2026-12-08, kod źródłowy). W webie, Desktopie, na iOS i Androidzie awatar bota znajduje się po lewej stronie, przy dolnej krawędzi dymka. Data wysłania jest pod wiadomością.

Status (2026-12-06, kod źródłowy). W webie, Desktopie oraz natywnych aplikacjach iOS i Android lista **Bots** zawiera prywatne czaty i grupy botów właściciela. Grupa należy do właściciela i może łączyć boty o różnych przydziałach projektów, także boty bez dostępu do projektów. Na polecenie właściciela bot może utworzyć grupę z prywatnego czatu lub zaprosić nowych uczestników do trwającej rozmowy grupowej. W zwykłym czacie wiadomość bez oznaczeń kieruje pytanie do wszystkich botów w grupie. Wzmianki wybrane przez właściciela wskazują konkretne boty, które mają odpowiedzieć. Podczas pracy na osi czatu widać aktywność poszczególnych botów. Gateway z SQLite przechowuje skład, wpisy, stan zleceń i wersje źródeł syntezy. Dostępność w poszczególnych kanałach podają [wydania Canopy](release.md).

Status (2026-12-06, kod źródłowy). W webie i Desktopie nagłówek grupy pokazuje na środku maskotki uczestniczących botów, nazwę grupy i listę uczestników. Przewijane wiadomości rozmywają się za nagłówkiem. Kliknięcie maskotek lub nazwy aktywnej grupy otwiera **Edit group**. Trzy kropki w prawym górnym rogu otwierają **Group settings**. W Desktopie tło nagłówka przepuszcza kliknięcia do menu, a za wolne miejsce w nagłówku można przeciągnąć okno.

Status (2026-12-06, kod źródłowy). W webie i Desktopie po najechaniu na grupę na liście **Bots** pojawia się przycisk archiwizacji i menu z trzema kropkami. To samo menu otwiera prawy przycisk myszy. Po potwierdzeniu **Archive group** bieżąca praca botów w tej grupie zostaje zatrzymana, a historia rozmowy jest dostępna w **Archived chats**.

Status (2026-12-06, kod źródłowy). Na iOS i Androidzie trzy kropki przy aktywnej grupie lub długie przytrzymanie jej wiersza na liście **Bots** otwierają menu grupy. W zależności od obsługi przez gateway menu zawiera **Edit group** i **Archive group**. Archiwizacja wymaga potwierdzenia, a historię grupy można potem otworzyć w **Archived chats**.

## Pytanie do grupy

W panelu **Bots** otwórz **New chat → Create group**. Nadaj grupie nazwę i wybierz od 1 do 32 botów. Możesz wskazać domyślnego prowadzącego.

Po zapisaniu grupa pojawia się pod własną nazwą na tej samej liście co boty. Widać na niej awatary uczestników oraz podgląd ostatniej wiadomości. Wyszukiwanie obejmuje nazwę grupy, nazwy botów i podgląd. Kliknięcie wiersza otwiera czat. Twoje wiadomości pojawiają się po prawej, a wypowiedzi botów po lewej z nazwą autora. Kolejność odpowiada kolejności publikacji, również gdy dwie dyskusje trwają równocześnie.

Na telefonie wpisz wiadomość i dotknij przycisku wysyłania. W webie i Desktopie możesz też nacisnąć Enter. Wszystkie boty w grupie dostaną to samo pytanie. Aby poprosić o odpowiedź konkretnego bota, wpisz `@` i wybierz uczestnika z listy. Możesz oznaczyć kilka botów w jednym wpisie. Na przykład w grupie QA, Docs i Release pytanie z oznaczeniami `@QA` i `@Docs` uruchamia dwie odpowiedzi. Release nadal widzi wpis we wspólnej historii. Kolejną wiadomość adresujesz od nowa.

**Reply** do zwykłego wpisu dodaje cytat. Na telefonie przytrzymaj wiadomość, aby otworzyć to działanie. Odbiorców wybierasz wzmiankami we własnej wiadomości. **Answer question** przy pytaniu konsultanta dostarcza odpowiedź do oczekującego zadania. Pod przyciskiem **Message options** możesz zmienić format, np. opublikować notatkę lub zamówić syntezę.

| Format | Kto odpowiada |
|---|---|
| **Note** | Wpis trafia na oś grupy. Nie wymaga wywołania modelu. |
| **Group message** | Każdy z adresatów dostaje pytanie i historię do tego samego miejsca. Pierwsza opinia QA nie zmienia wejścia bota, który zacznie odpowiadać w tej samej rundzie. Po opublikowaniu odpowiedzi bot może poprosić inne boty z grupy o odpowiedź w kolejnych turach (domyślnie do 8 dodatkowych tur, można zmienić na 0–24 w **Message options**). Kolejne tury botów uruchamiają się po kolei, widzą bieżącą historię rozmowy i nie mają uprawnień do zapraszania członków ani delegowania wątków. |
| **Opinions and synthesis** | Po zebraniu opinii od maksymalnie czterech botów prowadzący otrzymuje osobne zlecenie podsumowania. Możesz wybrać tego samego bota do obu ról. Panel o trzech opiniujących z syntezą wymaga maksymalnie czterech tur roboczych. |
| **Shared task** | Prowadzący odpowiada sam lub zadaje pytania najwyżej dwóm różnym konsultantom z wybranej puli. Gateway zbiera odpowiedzi i przekazuje je prowadzącemu do syntezy. Konsultant może zadać właścicielowi pytanie. Odpowiedź na ten konkretny wpis wraca do oczekującej pracy. |

## Polecenie utworzenia grupy lub zaproszenia bota

W prywatnym czacie Canopy napisz np. „Utwórz grupę Przegląd z botami QA i Docs”. Bot może odszukać wskazanych uczestników i założyć grupę z takim składem. Przy polityce wymagającej zgody zobaczysz nazwę grupy i listę botów przed utworzeniem. Nowa rozmowa pojawia się na liście **Bots**. Prywatne wiadomości zostają w dotychczasowym czacie.

W działającej grupie napisz np. „Dodaj QA i Docs do grupy”. Zaproszenie może wykonać bot odpowiadający na Twoją wiadomość. Podaj dokładne nazwy lub identyfikatory botów. Przy niejednoznacznej nazwie użyj identyfikatora. Jeśli zaproponowany skład wymaga potwierdzenia, wybierz **Answer question** przy propozycji i odpowiedz „tak” lub „yes”. Zmiana składu zatrzymuje bieżące odpowiedzi. W rozmowie pojawi się informacja o dodanych botach. Od tego miejsca grupa może otrzymywać kolejne wiadomości, a wcześniejszą historię nadal widzi właściciel.

## Kiedy boty pracują

Status (2026-12-06, kod źródłowy). Web, Desktop, iOS i Android pokazują bieżącą czynność przy awatarze i nazwie bota nad polem wiadomości. Na przykład QA może wyświetlać **Reading messages…** przy odczycie historii lub materiału, podczas gdy Docs pokazuje **Typing…**. Kilka botów czekających na swoją kolej zajmuje jeden wiersz. Po publikacji odpowiedzi znika wiersz pracy jej autora.

Przy włączonych animacjach przez etykiety aktywnej pracy przesuwa się delikatny połysk. Etykiety oczekiwania na odpowiedź użytkownika, workera lub miejsce w kolejce mają statyczny tekst.

Jeśli bot delegował pracę do wątku w udostępnionym workspace, **Waiting for a thread result** pozostaje widoczne przy jego nazwie, także po opublikowaniu odpowiedzi. Wiersz znika po zakończeniu lub przerwaniu delegowanej tury, zatrzymaniu zlecenia albo utracie dostępu do workspace’u.

Otwarta grupa pobiera lekką aktualizację z nazwanymi stanami aktywnych zleceń i informacją o trwających delegacjach. Starszy gateway nadal udostępnia obsługiwane stany w zwykłym odczycie grupy.

## Termin, zatrzymanie i ponowienie

Domyślny czas zbierania wynosi 15 minut. Przy wysyłce można wybrać od minuty do doby. Przy dymkach otwórz **Reply actions** (przycisk z trzema kropkami). **Stop reply from…** zatrzymuje jednego bota. **Stop request** zatrzymuje całe zlecenie wraz z oczekującą syntezą. **Close collection** kończy zbieranie wcześniej, zachowując dostępne opinie i listę brakujących głosów.

Gateway zapisuje pytanie i dostawy w jednej transakcji. Powtórzenie tego samego żądania przez klienta po utracie połączenia zwraca przyjęty wpis. Zbieranie nie zajmuje workera prowadzącego. Przy zamknięciu gateway zapisuje identyfikatory i rewizje opinii oraz dopuszczonych raportów. Synteza odwołuje się do tego zestawu. Późniejsze wyniki widać w dyskusji. Odświeżenie syntezy zamawia osobną pracę na zaktualizowanym zestawie. Gdy zawiedzie sam prowadzący, można ponowić syntezę, zachowując pracę opiniujących.

## Kontekst i udostępnianie

Worker oddziela sesje członka grupy od jego prywatnego czatu i innych grup. Przy wznowieniu sprawdza poprzedni zakres historii, a po utracie sesji odtwarza widoczne wpisy. Zmiana składu lub reset zamyka epokę. Nowy skład zaczyna z pustą historią wykonawczą. Właściciel może odczytać wcześniejsze wpisy. Archiwizacja zamyka grupę dla kolejnych zleceń.

Aby bot mógł zajrzeć do projektu, właściciel wybiera katalog roboczy przy wysłaniu pytania. Bot z dostępem do projektu tego katalogu może zlecić wątek tylko do odczytu dla pierwotnego pytania właściciela. Pozostałe boty nadal mogą odpowiadać w grupie. Po zakończeniu do grupy trafiają identyfikatory wątku i tury oraz stan wykonania. **Stan „completed” oznacza zakończenie tury.** Wnioski i wyniki poleceń właściciel może sprawdzić w wątku. Osobny wybór pliku lub pól potwierdzenia określa materiał udostępniony całej grupie. [Materiały grupy](bots.md#materiały-grupy)

Właściciel ustawia kontrolę kompletności oddzielnie dla każdej grupy. Nowe grupy zaczynają z wyłączoną kontrolą. Istniejące zachowują tryb obowiązujący przed migracją. Kontrola jednej opinii lub syntezy korzysta z osobnego limitu reakcji i nie uruchamia panelu ponownie. [Kontrola zakończenia](finish-check.md)
