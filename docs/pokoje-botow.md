# Pokoje projektowe botów

Status (2026-12-06, kod źródłowy). W webie, Desktopie oraz natywnych aplikacjach iOS i Android lista **Bots** zawiera prywatne czaty oraz pokoje właściciela. W zwykłym czacie wiadomość bez oznaczeń kieruje pytanie do wszystkich botów w pokoju. Wzmianki wybrane przez właściciela wskazują konkretne boty, które mają odpowiedzieć. Awatar autora jest wyśrodkowany względem dymka, a data wysłania znajduje się pod wiadomością. Podczas pracy na osi czatu widać aktywność poszczególnych botów. Gateway z SQLite przechowuje skład, wpisy, stan zleceń i wersje źródeł syntezy. Dostępność w poszczególnych kanałach podają [wydania Canopy](release.md).

Status (2026-12-06, kod źródłowy). W webie i Desktopie nagłówek pokoju pokazuje na środku maskotki uczestniczących botów, nazwę pokoju i listę uczestników. Przewijane wiadomości rozmywają się za nagłówkiem. Kliknięcie maskotek lub nazwy aktywnego pokoju otwiera **Edit room**, a link z nazwą projektu prowadzi do jego zakładki **Rooms**.

## Pytanie do pokoju

W panelu **Bots** otwórz **New chat → Create room**. Wybierz projekt, nadaj pokojowi nazwę i zaznacz boty z dostępem do projektu. Pokój mieści do 32 botów. Możesz wskazać domyślnego prowadzącego. Pokój można też założyć w zakładce **Rooms** wybranego projektu.

Po zapisaniu pokój pojawia się pod własną nazwą na tej samej liście co boty. Widać na niej awatary uczestników oraz podgląd ostatniej wiadomości. Wyszukiwanie obejmuje nazwę pokoju, nazwy botów i podgląd. Kliknięcie wiersza otwiera czat. Twoje wiadomości pojawiają się po prawej, a wypowiedzi botów po lewej z nazwą autora. Kolejność odpowiada kolejności publikacji, również gdy dwie dyskusje trwają równocześnie.

Na telefonie wpisz wiadomość i dotknij przycisku wysyłania. W webie i Desktopie możesz też nacisnąć Enter. Wszystkie boty w pokoju dostaną to samo pytanie. Aby poprosić o odpowiedź konkretnego bota, wpisz `@` i wybierz uczestnika z listy. Możesz oznaczyć kilka botów w jednym wpisie. Na przykład w pokoju QA, Docs i Release pytanie z oznaczeniami `@QA` i `@Docs` uruchamia dwie odpowiedzi. Release nadal widzi wpis we wspólnej historii. Kolejną wiadomość adresujesz od nowa.

**Reply** do zwykłego wpisu dodaje cytat. Na telefonie przytrzymaj wiadomość, aby otworzyć to działanie. Odbiorców wybierasz wzmiankami we własnej wiadomości. **Answer question** przy pytaniu konsultanta dostarcza odpowiedź do oczekującego zadania. Pod przyciskiem **Message options** możesz zmienić format, np. opublikować notatkę lub zamówić syntezę.

| Format | Kto odpowiada |
|---|---|
| **Note** | Wpis trafia na oś pokoju. Nie wymaga wywołania modelu. |
| **Group message** | Każdy z adresatów dostaje pytanie i historię do tego samego miejsca. Pierwsza opinia QA nie zmienia wejścia bota, który zacznie odpowiadać później. |
| **Opinions and synthesis** | Po zebraniu opinii od maksymalnie czterech botów prowadzący otrzymuje osobne zlecenie podsumowania. Możesz wybrać tego samego bota do obu ról. Panel o trzech opiniujących z syntezą wymaga maksymalnie czterech tur roboczych. |
| **Shared task** | Prowadzący odpowiada sam lub zadaje pytania najwyżej dwóm różnym konsultantom z wybranej puli. Gateway zbiera odpowiedzi i przekazuje je prowadzącemu do syntezy. Konsultant może zadać właścicielowi pytanie. Odpowiedź na ten konkretny wpis wraca do oczekującej pracy. |

## Kiedy boty pracują

Przy awatarze i nazwie bota widać jego bieżącą czynność. Dwa boty mogą pracować równocześnie. Na przykład przy QA pojawia się **Reading the room…**, gdy odczyta historię lub materiał, a przy Docs **Typing…**, gdy zacznie pisać odpowiedź. Kilka botów czekających na swoją kolej zajmuje jeden wiersz. Po publikacji odpowiedzi znika dymek pracy jej autora. Gdy wszyscy odpowiedzą, na osi zostają pytanie i odpowiedzi.

Otwarty pokój pobiera lekką aktualizację stanu aktywnych zleceń. Gateway przesyła identyfikator zlecenia i nazwany stan. Starszy gateway nadal udostępnia ogólny stan pracy przez zwykły odczyt pokoju.

## Termin, zatrzymanie i ponowienie

Domyślny czas zbierania wynosi 15 minut. Przy wysyłce można wybrać od minuty do doby. Przy dymkach otwórz **Reply actions** (przycisk z trzema kropkami). **Stop reply from…** zatrzymuje jednego bota. **Stop request** zatrzymuje całe zlecenie wraz z oczekującą syntezą. **Close collection** kończy zbieranie wcześniej, zachowując dostępne opinie i listę brakujących głosów.

Gateway zapisuje pytanie i dostawy w jednej transakcji. Powtórzenie tego samego żądania przez klienta po utracie połączenia zwraca przyjęty wpis. Zbieranie nie zajmuje workera prowadzącego. Przy zamknięciu gateway zapisuje identyfikatory i rewizje opinii oraz dopuszczonych raportów. Synteza odwołuje się do tego zestawu. Późniejsze wyniki widać w dyskusji. Odświeżenie syntezy zamawia osobną pracę na zaktualizowanym zestawie. Gdy zawiedzie sam prowadzący, można ponowić syntezę, zachowując pracę opiniujących.

## Kontekst i udostępnianie

Worker oddziela sesje członka pokoju od jego prywatnego czatu i innych pokoi. Przy wznowieniu sprawdza poprzedni zakres historii, a po utracie sesji odtwarza widoczne wpisy. Zmiana składu lub reset zamyka epokę. Nowy skład zaczyna z pustą historią wykonawczą. Właściciel może odczytać wcześniejsze wpisy. Archiwizacja zamyka pokój dla kolejnych zleceń.

Aby bot mógł zajrzeć do projektu, właściciel wybiera katalog roboczy przy wysłaniu pytania. Bot może wtedy zlecić jeden wątek tylko do odczytu dla pierwotnego pytania właściciela. Po zakończeniu do pokoju trafiają identyfikatory wątku i tury oraz stan wykonania. **Stan „completed” oznacza zakończenie tury.** Wnioski i wyniki poleceń właściciel może sprawdzić w wątku. Osobny wybór pliku lub pól potwierdzenia określa materiał udostępniony całej grupie. [Materiały pokoju](bots.md#materiały-pokoju)

Kontrolę kompletności ustawia się dla projektu. Pokój może odziedziczyć politykę albo zawęzić jej zakres. Kontrola jednej opinii lub syntezy korzysta z osobnego limitu reakcji i nie uruchamia panelu ponownie. [Kontrola zakończenia](finish-check.md)
