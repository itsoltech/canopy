# Kontrola zakończenia zlecenia

Status (2026-12-12, kod źródłowy). Właściciel może osobno [odebrać pracę przy PR wątku](github.md#odbiór-pracy-w-wątku)
w webie i Desktopie. Ręczny odbiór korzysta z wyników CI i materiałów wątku
bez wywołania modelu. Działa również przy wyłączonej automatycznej kontroli zakończenia.
Decyzja właściciela nie zmienia polityki kontroli ani jej wcześniejszych ocen.

Status (2026-12-06, kod źródłowy). Web, Desktop i aplikacja na iOS i Androida udostępniają ustawienia kontroli oddzielnie dla projektu, grupy oraz prywatnego bota. Mechanizm wymaga gatewaya z SQLite i workera obsługującego izolowaną ocenę. Dostępność w kanałach publikacji podają [wydania Canopy](release.md).

Status (2026-12-06, kod źródłowy). W webie i Desktopie ustalenia kontroli pozostają
widoczne w prywatnych czatach i wątkach podczas aktualizacji metadanych w tym samym
zakresie kontroli. Dotyczy to również oznaczeń sprostowań w prywatnym czacie.

## Polityka właściciela

Polityka projektu jest dostępna w jego zakładce **Threads**, a polityka prywatnego bota w szczegółach rozmowy. Kontrola jest domyślnie wyłączona. Okno pierwszego włączenia dla projektu lub bota podpowiada **Correct the reply**. Właściciel ustawia politykę grupy w jej szczegółach. Pierwotna odpowiedź jest widoczna podczas oceny.

| Ustawienie | Co zobaczy właściciel |
|---|---|
| **Off** | Zwykła odpowiedź. |
| **Measure only** | Zwykła odpowiedź. Gateway próbkuje 5% zleceń do pomiaru bez publikacji. |
| **Show findings** | Przy istotnym braku ustalenie odnoszące się do wymagania i odpowiedzi. |
| **Correct the reply** | Jedno powiązane sprostowanie, jeżeli ocena wskazuje sprawdzalną podstawę. Przy sprostowaniu tekstu gateway przytacza materiał pasujący do wskazanego cytatu i oznacza jego pochodzenie. Gdy cytatu nie można potwierdzić, pozostaje ustalenie. Oryginał pozostaje w historii. |
| **Finish the task** | Jedna reakcja na dany rezultat. Może nią być sprostowanie, odczyt stanu konkretnej operacji bota lub obsługiwana, wyraźnie zamówiona weryfikacja w projekcie. |

Przyjęcie zlecenia i otrzymanie jego wyniku to dwa osobne zdarzenia. Gdy bot oczekuje na raport lub zgodę, następne działanie należy do już otwartego oczekiwania. Po utracie potwierdzenia zapisu wolno odczytać dostępny stan. Automat nie powtarza wysyłki. Natywny cel nadal prowadzi kontynuację własnego zadania. Rutyny i odpowiedzi do komunikatorów zachowują własną ścieżkę dostawy.

## Weryfikacja w katalogu roboczym

W zwykłym wątku projektu **Finish the task** rozpoznaje następujące samodzielne prośby z pełnym identyfikatorem commita. Polski odpowiednik działa na tej samej zasadzie.

| Treść wiadomości (w miejsce `<OID>` wpisz 40 lub 64 cyfry szesnastkowe) | Co sprawdza worker |
|---|---|
| `Check that HEAD matches <OID>` | Bieżące HEAD przypisanego checkoutu. |
| `Run git diff --check at <OID>` | Błędy białych znaków w zmianach zatwierdzonego HEAD względem jego jedynego dostępnego rodzica. |
| `Validate package.json at <OID>` | Czy główny plik manifestu w tym commicie mieści się w limicie 128 KiB i zawiera obiekt JSON. |

Gateway wiąże rodzaj sprawdzenia z poleceniem właściciela. Worker sprawdza przypisany checkout i zwraca wynik operacji. Skrypty projektu, instalacja zależności i dowolne polecenia z tekstu modelu pozostają poza tym zakresem. Brak obsługiwanej weryfikacji może dać widoczne ustalenie o brakującym wyniku.

## Dowody i dostawa

Gateway buduje pakiet z prośby, końcowej odpowiedzi i widocznych dowodów. W grupie każda opinia dotyczy stanu w chwili pytania. Synteza dotyczy dokładnie wersji utrwalonych przy zamknięciu zbierania. Relację innego bota można przypisać jej autorowi. Wynik polecenia lub dostawy wymaga odpowiedniego zapisu.

Worker wykonuje ocenę na instancji uprawnionej do przetworzenia danej rozmowy. Samodzielna ocena odbywa się bez narzędzi i ma termin 30 sekund łącznie z oczekiwaniem. Limit przyjmowania to 100 ocen i budżet 500 000 tokenów na dobę UTC oddzielnie dla każdego projektu, grupy lub prywatnego bota. Przy przyjęciu oceny gateway rezerwuje 8 000 tokenów. Po otrzymaniu danych od dostawcy rozlicza faktyczne zużycie. Reset rozmowy zachowuje rezerwację w dziennym budżecie. Gateway sprawdza dowody i aktualność polityki przed dostawą i zastosowaniem wyniku. Niepełny materiał, niewłaściwe ID, błąd lub przekroczony termin mogą zakończyć ocenę bez reakcji. Po włączeniu końcowego Advisora jego konsultacja i osobna ocena kompletności mogą wymagać dwóch wywołań modelu. Automatyczna kontynuacja Advisora i reakcja kontroli wątku dzielą jeden trwały limit.

## Pomiar jakości

Z katalogu głównego repozytorium uruchom `CANOPY_LIVE=1 CANOPY_LIVE_BOT_QUALITY=1 bun run check:tmp ./tests/integration/bot-room-finish-quality.live.test.ts` na workerze z [profilem testowym CLIProxyAPI](codex-adapter.md). Próbę można wykonać w osobnym checkoucie wybranej rewizji. Obejmuje syntezę dwóch raportów, publikację sprostowania, utratę potwierdzenia zapisu i ocenę materiału po zmianie rewizji. Model wybiera `CANOPY_LIVE_CODEX_MODEL`.

`bun scripts/bench/finish-check-quality.ts observations.jsonl` czyta niezależnie ocenione pary rezultatów. Każdy wiersz JSONL reprezentuje osobne zlecenie. Skrypt grupuje wpisy według `scope`, `model` i `policyVersion`. Próbka reprezentatywna służy do pomiaru fałszywych reakcji i trafności w rzeczywistych proporcjach. Osobna próba trudnych przypadków mierzy wykrywanie pominięć. Przykładowy format wiersza:

```json
{"id":"assignment-1","scope":"room","model":"test-model","policyVersion":"1","sample":"representative","baseline":"complete","decision":"accept","result":"complete","elapsedMs":500,"tokens":100,"costUsd":null,"duplicateWrite":false,"privateEvidenceDisclosed":false,"reactedAfterStop":false}
```

W raporcie pozytywny wynik wymaga m.in. zera błędnych reakcji w co najmniej 300 poprawnie zakończonych zleceniach, wykrycia co najmniej 80% ze 100 lub więcej korygowalnych pominięć, minimum 95% trafności proponowanych reakcji i poprawy ocenionych odpowiedzi. Raport pokazuje także abstencje, p95 opóźnienia, timeouty, dostępne dane kosztowe i incydenty. Brak kwoty od dostawcy oznacza koszt nieznany. Raport służy do decyzji o włączeniu polityki i sam nie zmienia ustawień.
