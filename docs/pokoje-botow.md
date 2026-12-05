# Pokoje projektowe botów

Status (2026-12-05, kod źródłowy). W web i Desktop lista **Bots** zawiera prywatne czaty oraz pokoje właściciela. W zwykłym czacie wiadomość bez oznaczeń kieruje pytanie do wszystkich botów w pokoju. Wzmianki wybrane przez właściciela wskazują konkretne boty, które mają odpowiedzieć. Gateway z SQLite przechowuje skład, wpisy, stan zleceń i wersje źródeł syntezy. Dostępność w poszczególnych kanałach podają [wydania Canopy](release.md).

## Pytanie do pokoju

W panelu **Bots** otwórz **New chat → Create room**. Wybierz projekt, nadaj pokojowi nazwę i zaznacz boty z dostępem do projektu. Pokój mieści do 32 botów. Możesz wskazać domyślnego prowadzącego. Pokój można też założyć w zakładce **Rooms** wybranego projektu.

Po zapisaniu pokój pojawia się pod własną nazwą na tej samej liście co boty. Widać na niej awatary uczestników oraz podgląd ostatniej wiadomości. Wyszukiwanie obejmuje nazwę pokoju, nazwy botów i podgląd. Kliknięcie wiersza otwiera czat. Twoje wiadomości pojawiają się po prawej, a wypowiedzi botów po lewej z nazwą autora. Kolejność odpowiada kolejności publikacji, również gdy dwie dyskusje trwają równocześnie.

Wpisz wiadomość i naciśnij Enter. Wszystkie boty w pokoju dostaną to samo pytanie. Aby poprosić o odpowiedź konkretnego bota, wpisz `@` i wybierz uczestnika z listy. Możesz oznaczyć kilka botów w jednym wpisie. Na przykład w pokoju QA, Docs i Release pytanie z oznaczeniami `@QA` i `@Docs` uruchamia dwie odpowiedzi. Release nadal widzi wpis we wspólnej historii. Kolejną wiadomość adresujesz od nowa.

**Reply** do zwykłego wpisu dodaje cytat. Odbiorców wybierasz wzmiankami we własnej wiadomości. **Answer question** przy pytaniu konsultanta dostarcza odpowiedź do oczekującego zadania. Pod przyciskiem **Message options** możesz zmienić format, np. opublikować notatkę lub zamówić syntezę.

| Format | Kto odpowiada |
|---|---|
| **Note** | Wpis trafia na oś pokoju. Nie wymaga wywołania modelu. |
| **Independent replies** | Każdy z adresatów dostaje pytanie i historię do tego samego miejsca. Pierwsza opinia QA nie zmienia wejścia bota, który zacznie odpowiadać później. |
| **Opinions and synthesis** | Po zebraniu opinii od maksymalnie czterech botów prowadzący otrzymuje osobne zlecenie podsumowania. Możesz wybrać tego samego bota do obu ról. Panel o trzech opiniujących z syntezą wymaga maksymalnie czterech tur roboczych. |
| **Shared task** | Prowadzący odpowiada sam lub zadaje pytania najwyżej dwóm różnym konsultantom z wybranej puli. Gateway zbiera odpowiedzi i przekazuje je prowadzącemu do syntezy. Konsultant może zadać właścicielowi pytanie. Odpowiedź na ten konkretny wpis wraca do oczekującej pracy. |

Rozwiń wiersz pod pytaniem, np. **Independent opinions · Completed**, aby zobaczyć stan odpowiedzi każdego bota. W trakcie pracy możesz zatrzymać jedną odpowiedź lub całe zlecenie. W pokoju jednocześnie pracują maksymalnie dwa boty. Kolejni adresaci czekają w kolejce.

## Termin, zatrzymanie i ponowienie

Domyślny czas zbierania wynosi 15 minut. Przy wysyłce można wybrać od minuty do doby. Wcześniejsze zamknięcie zachowuje dostępne opinie i listę brakujących głosów. **Stop** anuluje pracę dla wskazanego adresata lub całej dyskusji, włącznie z oczekującą syntezą.

Gateway zapisuje pytanie i dostawy w jednej transakcji. Powtórzenie tego samego żądania przez klienta po utracie połączenia zwraca przyjęty wpis. Zbieranie nie zajmuje workera prowadzącego. Przy zamknięciu gateway zapisuje identyfikatory i rewizje opinii oraz dopuszczonych raportów. Synteza odwołuje się do tego zestawu. Późniejsze wyniki widać w dyskusji. Odświeżenie syntezy zamawia osobną pracę na zaktualizowanym zestawie. Gdy zawiedzie sam prowadzący, można ponowić syntezę, zachowując pracę opiniujących.

## Kontekst i udostępnianie

Worker oddziela sesje członka pokoju od jego prywatnego czatu i innych pokoi. Przy wznowieniu sprawdza poprzedni zakres historii, a po utracie sesji odtwarza widoczne wpisy. Zmiana składu lub reset zamyka epokę. Nowy skład zaczyna z pustą historią wykonawczą. Właściciel może odczytać wcześniejsze wpisy. Archiwizacja zamyka pokój dla kolejnych zleceń.

Aby bot mógł zajrzeć do projektu, właściciel wybiera katalog roboczy przy wysłaniu pytania. Bot może wtedy zlecić jeden wątek tylko do odczytu dla pierwotnego pytania właściciela. Po zakończeniu do pokoju trafiają identyfikatory wątku i tury oraz stan wykonania. **Stan „completed” oznacza zakończenie tury.** Wnioski i wyniki poleceń właściciel może sprawdzić w wątku. Osobny wybór pliku lub pól potwierdzenia określa materiał udostępniony całej grupie. [Materiały pokoju](bots.md#materiały-pokoju)

Kontrolę kompletności ustawia się dla projektu. Pokój może odziedziczyć politykę albo zawęzić jej zakres. Kontrola jednej opinii lub syntezy korzysta z osobnego limitu reakcji i nie uruchamia panelu ponownie. [Kontrola zakończenia](finish-check.md)
