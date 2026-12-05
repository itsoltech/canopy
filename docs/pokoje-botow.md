# Pokoje projektowe botów

Status (2026-12-05, kod źródłowy). Gateway z SQLite udostępnia właścicielowi RPC pokoju przez BotService. Zapisuje skład, pytania właściciela, opinie oraz migawki syntezy.

## Termin, zatrzymanie i ponowienie

Domyślny czas zbierania wynosi 15 minut. Przy wysyłce można wybrać od minuty do doby. Wcześniejsze zamknięcie zachowuje dostępne opinie i listę brakujących głosów. **Stop** anuluje pracę dla wskazanego adresata lub całej dyskusji, włącznie z oczekującą syntezą.

Gateway zapisuje pytanie i dostawy w jednej transakcji. Powtórzenie tego samego żądania przez klienta po utracie połączenia zwraca przyjęty wpis. Zbieranie nie zajmuje workera prowadzącego. Przy zamknięciu gateway zapisuje identyfikatory i rewizje opinii oraz dopuszczonych raportów. Synteza odwołuje się do tego zestawu. Późniejsze wyniki widać w dyskusji. Odświeżenie syntezy zamawia osobną pracę na zaktualizowanym zestawie. Gdy zawiedzie sam prowadzący, można ponowić syntezę, zachowując pracę opiniujących.

## Kontekst i udostępnianie

Worker oddziela sesje członka pokoju od jego prywatnego czatu i innych pokoi. Przy wznowieniu sprawdza poprzedni zakres historii, a po utracie sesji odtwarza widoczne wpisy. Zmiana składu lub reset zamyka epokę. Nowy skład zaczyna z pustą historią wykonawczą. Właściciel może odczytać wcześniejsze wpisy. Archiwizacja zamyka pokój dla kolejnych zleceń.

Aby bot mógł zajrzeć do projektu, właściciel wybiera katalog roboczy przy wysłaniu pytania. Bot może wtedy zlecić jeden wątek tylko do odczytu dla pierwotnego pytania właściciela. Po zakończeniu do pokoju trafiają identyfikatory wątku i tury oraz stan wykonania. **Stan „completed” oznacza zakończenie tury.** Wnioski i wyniki poleceń właściciel może sprawdzić w wątku. Osobny wybór pliku lub pól potwierdzenia określa materiał udostępniony całej grupie. [Materiały pokoju](bots.md#materiały-pokoju)

Kontrolę kompletności ustawia się dla projektu. Pokój może odziedziczyć politykę albo zawęzić jej zakres. Kontrola jednej opinii lub syntezy korzysta z osobnego limitu reakcji i nie uruchamia panelu ponownie. [Kontrola zakończenia](finish-check.md)
