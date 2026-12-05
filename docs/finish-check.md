# Kontrola zakończenia zlecenia

Status (2026-12-05, kod źródłowy). Gateway udostępnia ustawienia kontroli dla projektu, pokoju oraz prywatnego bota przez GetBotFinishPolicy i UpdateBotFinishPolicy. ListBotFinishFindings zwraca właścicielowi ustalenia dla widocznych źródeł.

## Weryfikacja w katalogu roboczym

W zwykłym wątku projektu **Finish the task** rozpoznaje następujące samodzielne prośby z pełnym identyfikatorem commita. Polski odpowiednik działa na tej samej zasadzie.

| Treść wiadomości (w miejsce `<OID>` wpisz 40 lub 64 cyfry szesnastkowe) | Co sprawdza worker |
|---|---|
| `Check that HEAD matches <OID>` | Bieżące HEAD przypisanego checkoutu. |
| `Run git diff --check at <OID>` | Błędy białych znaków w zmianach zatwierdzonego HEAD względem jego jedynego dostępnego rodzica. |
| `Validate package.json at <OID>` | Czy główny plik manifestu w tym commicie mieści się w limicie 128 KiB i zawiera obiekt JSON. |

Gateway wiąże rodzaj sprawdzenia z poleceniem właściciela. Worker sprawdza przypisany checkout i zwraca wynik operacji. Skrypty projektu, instalacja zależności i dowolne polecenia z tekstu modelu pozostają poza tym zakresem. Brak obsługiwanej weryfikacji może dać widoczne ustalenie o brakującym wyniku.

## Dowody i dostawa

Gateway buduje pakiet z prośby, końcowej odpowiedzi i widocznych dowodów. W pokoju każda opinia dotyczy stanu w chwili pytania. Synteza dotyczy dokładnie wersji utrwalonych przy zamknięciu zbierania. Relację innego bota można przypisać jej autorowi. Wynik polecenia lub dostawy wymaga odpowiedniego zapisu.

Worker wykonuje ocenę na instancji uprawnionej do przetworzenia danej rozmowy. Samodzielna ocena odbywa się bez narzędzi i ma termin 30 sekund łącznie z oczekiwaniem. Limit przyjmowania to 100 ocen i budżet 500 000 tokenów na dobę UTC dla projektu lub oddzielnego prywatnego bota. Przy przyjęciu oceny gateway rezerwuje 8 000 tokenów. Po otrzymaniu danych od dostawcy rozlicza faktyczne zużycie. Reset rozmowy zachowuje rezerwację w dziennym budżecie. Gateway sprawdza dowody i aktualność polityki przed dostawą i zastosowaniem wyniku. Niepełny materiał, niewłaściwe ID, błąd lub przekroczony termin mogą zakończyć ocenę bez reakcji. Po włączeniu końcowego Advisora jego konsultacja i osobna ocena kompletności mogą wymagać dwóch wywołań modelu. Automatyczna kontynuacja Advisora i reakcja kontroli wątku dzielą jeden trwały limit.
