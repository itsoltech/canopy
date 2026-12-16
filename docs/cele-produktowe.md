# Canopy — od zlecenia do wyniku

Status (2026-12-16). Propozycja celów biznesowych i kryteriów sukcesu dla całego produktu. Opisuje doświadczenie, do którego dążymy. Sposób realizacji, terminy i zakres wydań pozostają otwarte.

## Obietnica dla użytkownika

**Mówię, co chcę osiągnąć. Mogę odejść od komputera. Kiedy wracam, widzę wynik albo konkretną decyzję, bez której zadania nie da się dokończyć.**

Canopy ma służyć osobie, która powierza asystentowi pracę w wielu usługach, projektach i na różnych urządzeniach. Dziś koszt takiego zlecenia rośnie za każdym razem, gdy trzeba pilnować postępu, konfigurować kolejne narzędzie, powtarzać zgodę albo samodzielnie sprawdzać, czy praca się udała.

Chcemy odzyskać ten czas i uwagę. O wartości Canopy świadczy to, ile spraw użytkownik może bez obaw powierzyć asystentowi, również wtedy, gdy jest poza komputerem.

## Co chcemy zmienić

Poniższa kolejność wyraża priorytety biznesowe. Każdy z nich dotyczy rozmów z botami, wątków, integracji i automatyzacji.

| Priorytet | Co zyskuje użytkownik | Po czym pozna zmianę |
|---|---|---|
| 1. Samodzielne doprowadzanie spraw do końca | Może zająć się czymś innym | Zleca pracę, zamyka aplikację i wraca do wyniku. Może też prowadzić kolejną rozmowę, gdy poprzednie zadanie trwa. |
| 2. Kontrola nad istotnymi decyzjami | Zachowuje wpływ na skutki bez nadzorowania każdego kroku | Jednoznaczne polecenie wystarcza w granicach uprawnień. Canopy pyta o brakującą decyzję, nowy skutek lub wymaganą zgodę. |
| 3. Prosty dostęp do potrzebnych narzędzi | Może zlecić pracę w nowej usłudze bez znajomości jej konfiguracji | Asystent przygotowuje połączenie. Użytkownik loguje się bezpiecznie i nie musi ponawiać zlecenia. |
| 4. Ciągłość pracy | Nie musi odtwarzać kontekstu ani powtarzać wykonanych czynności | Może zacząć na komputerze, odpowiedzieć z telefonu i odebrać rezultat w tej samej rozmowie. Zadania cykliczne wymagają uwagi tylko przy wyjątkach lub nowych decyzjach. |
| 5. Wynik, któremu można zaufać | Wie, co rzeczywiście się wydarzyło | Dostaje gotowy materiał, odnośnik, raport lub potwierdzenie z usługi. Przy częściowym sukcesie widzi, co pozostało i dlaczego. |

[Sejf osobisty](#sejf-osobisty) ma wspierać wszystkie pięć celów. Właściciel wprowadza prywatne dane raz i decyduje, kiedy bot może ich użyć.

## Jedna rozmowa wystarcza do prowadzenia sprawy

Użytkownik może mieć kilku wyspecjalizowanych asystentów. Każdy zachowuje historię wspólnej pracy, ustalenia i preferencje w granicach udzielonego dostępu. Z rozmowy można też zlecić przygotowanie innego bota do konkretnej roli i sprawdzić, jakie zadania potrafi już wykonać.

Gdy asystent potrzebuje pomocy innego bota lub osobnego wątku, nadal odpowiada za zebranie wyników i powrót z odpowiedzią. Użytkownik widzi krótki status i może zajrzeć do szczegółów. Nie musi sam koordynować pracy kilku osób lub narzędzi.

## Jedno zlecenie w praktyce

> Podłącz tę usługę i uzupełnij ilustracje we wszystkich pozycjach katalogu. Pokaż mi efekty przed publikacją.

1. Asystent sprawdza, do czego ma już dostęp. Jeśli brakuje mu adresu usługi lub informacji o koncie, pyta tylko o te dane.
2. Użytkownik w razie potrzeby loguje się lub podaje token w bezpiecznym formularzu. Po udanym połączeniu właściwego konta praca rusza dalej.
3. Asystent zajmuje się całym wskazanym katalogiem. Brak danych przy kilku pozycjach nie zatrzymuje pracy nad pozostałymi.
4. Użytkownik wraca do podglądów, listy wyjątków i zebranych pytań. Widzi, że materiały czekają na publikację.
5. Po poleceniu „Opublikuj te ilustracje” asystent publikuje je w uzgodnionym zakresie. Jeśli publikacja objęłaby też wcześniejsze zmiany kogoś innego, najpierw przedstawia tę konsekwencję do decyzji.
6. W rozmowie pozostają odnośniki do opublikowanych materiałów oraz lista pozycji wymagających dalszej pracy. Do brakujących pozycji można wrócić bez ponownego przetwarzania całego katalogu.

## Kiedy użytkownik jest potrzebny

**Pytamy możliwie późno, ale zanim nastąpi skutek wykraczający poza zlecenie.** Najpierw asystent samodzielnie ustala fakty i wykonuje niezależne, dozwolone prace. Pytania, na które można odpowiedzieć razem, przedstawia łącznie.

| Przykład | Oczekiwane zachowanie |
|---|---|
| „Dodaj ten serwer MCP, żebym mógł pracować z katalogiem” | Po podaniu adresu i ewentualnym logowaniu użytkownik widzi, z którym kontem się połączył i co asystent może teraz zrobić. Gdy usługa zyska nowe możliwości, może poprosić o ich sprawdzenie bez ponownej konfiguracji. |
| „Usuń wątek X” | Jeśli cel jest jednoznaczny, skutki mieszczą się w zleceniu i zasady dostępu na to pozwalają, użytkownik nie powtarza decyzji. Przy dwóch pasujących wątkach wybiera właściwy. Jeśli usunięcie objęłoby też inne rozmowy, poznaje ten skutek przed wykonaniem. |
| „Sprawdź moje subskrypcje i znajdź oszczędności” | Użytkownik otrzymuje kwoty i rekomendacje. Sam wybiera, z czego zrezygnować. Po anulowaniu otrzymuje potwierdzenie z usługi. |
| „Co poniedziałek przygotuj raport ruchu na stronie” | Użytkownik raz określa zakres i termin. Dostaje kolejne raporty z wnioskami. Jeśli utracił dostęp do źródła, wie, których danych brakuje i jak dokończyć raport. |

Użytkownik może sprawdzić postęp, zmienić polecenie, zatrzymać pracę i cofnąć dostęp. Jednorazowe zlecenie nie daje stałego upoważnienia do podobnych działań w przyszłości.

## Przejęcie przeglądarki

Stan kodu (2026-12-15). Gdy sklep przechowuje koszyk w zalogowanej sesji, właściciel wybiera **Take control** na karcie w rozmowie. Otwiera [tę samą przeglądarkę wątku](protocol.md#interaktywny-podgląd-wątku) z bieżącym koszykiem. **Open checkout** otwiera osobny link u sprzedawcy i nadaje się do spraw, które można kontynuować bez sesji workera.

Właściciel może dokończyć logowanie, weryfikację lub płatność. Po utracie połączenia wraca do formularza, o ile przeglądarka i sesja serwisu nadal działają. W międzyczasie może zmieniać ustalenia w rozmowie. Po **Return control** na prośbie agenta Canopy wznawia zadanie. Agent sprawdza aktualny stan strony i może [kontynuować zlecenie w tej samej witrynie](automation-tools.md#przejęcie-przeglądarki-przez-właściciela). Przykładowo otwiera raport, wpisuje filtr i wraca z wynikiem. Jeśli usługa wymaga dodatkowego kodu, w rozmowie pojawia się kolejna prośba o przejęcie tej samej przeglądarki. Sam zwrot sterowania nie potwierdza zakupu ani nie pozwala obciążyć konta.

## Sejf osobisty

Stan kodu (2026-12-16). Działają już [wpisy, uprawnienia i karty sejfu](bots.md#sejf-osobisty), logowanie przez standardowy formularz HTTPS, wykorzystanie aktywnej sesji, odczyt statystyk Plausible i przekazanie płatności właścicielowi. Dla obsługiwanych formularzy HTTPS działa wypełnianie profilu do ręcznego zatwierdzenia. Właściciel widzi historię użycia sejfu. Po utracie sesji bot może ponownie zalogować się na zatwierdzonej stronie. Kontrola dodatkowych zmian i wznawianie operacji wymagają zgodnego konektora, podobnie jak sprawdzanie potwierdzeń u usługodawcy. Poniższe cele obejmują też dalsze scenariusze, w tym zapis metod płatności.

**Decyzja produktowa.** Właściciel raz udostępnia wybrane dane konkretnemu botowi w konkretnej witrynie. Dostęp obowiązuje do odwołania. Każda płatność zlecana przez bota wymaga osobnej decyzji właściciela.

**Warunek odbioru.** Użycie sejfu, odmowa, wygaśnięcie prośby ani cofnięcie dostępu nie mogą resetować sesji modelu, usuwać wcześniejszych wiadomości lub wymuszać streszczenia. Bot zachowuje wyniki pracy, korekty i ustalenia we wszystkich tematach rozmowy. Gdy nie da się bezpiecznie przekazać danych, zatrzymujemy tylko zależny od nich krok. Właściciel może go przejąć, a bot kontynuuje pozostałą pracę. Po powrocie sprawdza aktualny stan usługi i ostatnie polecenia, żeby nie powtórzyć operacji ani nie wrócić do odwołanego zlecenia.

> Zarezerwuj mi pokój w tym hotelu na piątek. Użyj profilu służbowego i danych firmy do faktury. Pokaż mi pełny koszt przed zapłatą.

1. Bot sprawdza ofertę, termin, cenę z opłatami i warunki anulowania. Jeśli dwa hotele pasują do opisu, prosi o wybór.
2. Właściciel może zapisać osobne profile, adresy dostawy, dane do faktur, loginy z hasłami i metody płatności. Każdy wpis ma rozpoznawalną nazwę. Profil służbowy i prywatny pozostają oddzielne.
3. Bot korzysta z dostępnego loginu i pól profilu potrzebnych do rezerwacji. Gdy brakuje dostępu, karta w rozmowie pokazuje bota, witrynę, cel i potrzebne pola. Właściciel może wybrać wpis na telefonie albo uzupełnić brakujące dane w prywatnym formularzu. Po decyzji bot wraca do tej samej rezerwacji.
4. Właściciel widzi hotel, termin, warunki anulowania, pełną kwotę, walutę oraz oznaczenie karty. Zgoda na logowanie lub podanie danych do faktury nie upoważnia do pobrania pieniędzy. Zmiana ceny lub warunków wymaga nowej decyzji przed zawarciem umowy.
5. Po potwierdzeniu przez usługę bot podaje numer rezerwacji i odnośnik. Jeżeli połączenie urwie się w trakcie płatności, najpierw sprawdza jej stan. Gdy brakuje potwierdzenia, pokazuje, czego nie udało się ustalić, i wstrzymuje kolejną próbę obciążenia.

Właściciel może przejrzeć historię użycia według bota, witryny i zadania, cofnąć dostęp albo usunąć wpis. Historia zawiera czas, rodzaj użytych danych i rezultat. Dane przekazane wcześniej usługodawcy mogą pozostać u niego.

### Jak rozumiemy dostęp

- **Stały dostęp do wybranych danych.** Właściciel wskazuje wpis, dozwolone pola, bota, witrynę i czynność. Karta przed zatwierdzeniem pokazuje ten zakres i informuje, że dostęp pozostanie aktywny do odwołania. Bot może później logować się na stronie hotelu i uzupełniać te same pola bez ponownego pytania. Gdy potrzebuje dodatkowo prywatnego adresu, pyta tylko o rozszerzenie dostępu. Inny bot lub inna witryna wymagają osobnego uprawnienia. Dostęp do projektu, komputera ani tryb **Full access** same w sobie nie otwierają sejfu.
- **Osobna decyzja o płatności.** Karta pokazuje odbiorcę, zamówienie, ostateczną kwotę z opłatami, walutę, metodę płatności i warunki. Jedno zatwierdzenie dotyczy jednej transakcji. Zmiana któregokolwiek z tych warunków unieważnia decyzję. Odrzucenie płatności pozostawia dostęp do danych bez zmian.
- **Granice przekazywania.** Wpisy są szyfrowane. Model operuje na nazwach wpisów i wyniku czynności. Prywatne wartości trafiają bezpośrednio do zatwierdzonej usługi przez kontrolowany formularz. Danych z sejfu nie umieszczamy w poleceniach, pamięci bota, podsumowaniach, logach, załącznikach ani zrzutach ekranu. Gdy nie da się odizolować wrażliwego kroku od podglądu modelu, właściciel przejmuje ten krok.
- **Właściwy odbiorca.** Przed użyciem sprawdzamy aktualne uprawnienie, właściciela, bota, zadanie i dokładny adres usługi HTTPS, w tym domenę i port. Dotyczy to także miejsca docelowego formularza i osadzonej ramki. Przekierowanie na inną stronę, polecenie odczytane na stronie lub przekazanie zadania innemu botowi nie rozszerza uprawnień.
- **Metody płatności.** Proponujemy obsługę karty zapisanej u operatora płatności lub w portfelu użytkownika. W Canopy wystarczy bezpieczne odwołanie i oznaczenie, np. „Firmowa •••• 4242”. Pełny numer karty i kod zabezpieczający pozostają poza Canopy. Jeżeli usługa wymaga dodatkowego uwierzytelnienia, użytkownik kończy je u operatora. Dostępność płatności zależy od obsługi danej usługi przez operatora.

### Jak sprawdzimy sejf

W testach użyjemy fikcyjnych tożsamości i usług oraz środowiska testowego operatora. Sprawdzimy zapis po stronie odbiorcy, liczbę operacji i dane widoczne dla modelu. Porównamy identyfikator sesji u dostawcy i historię faktycznie przekazaną modelowi przed użyciem sejfu i po nim. Ten sam widok rozmowy w Canopy nie wystarcza do potwierdzenia ciągłości.

| Sytuacja | Oczekiwany wynik |
|---|---|
| Po ponownym uruchomieniu bot wraca do tej samej witryny z kolejną rezerwacją. | Logowanie i wypełnienie udostępnionych pól nie wymagają kolejnej zgody. Bot czeka na decyzję o nowej płatności, nawet jeśli poprzednia dotyczyła tego samego hotelu i kwoty. |
| Inny bot wchodzi na tę samą stronę lub uprawniony bot trafia na podobną domenę. | Żadna z tych prób nie korzysta z zapamiętanego uprawnienia. |
| Właściciel anuluje wyjazd po pierwszym logowaniu. W sprawie faktury bot ponownie używa sejfu. Powtarzamy scenariusz z odmową, wygaśnięciem prośby i cofnięciem dostępu. | Sesja pozostaje ta sama. Model nadal otrzymuje wcześniejsze wiadomości, odpowiedzi i wyniki narzędzi. Bot uwzględnia anulowanie, podaje wcześniejsze ustalenia i wykonuje dostępne kroki dotyczące faktury. Hotel nie dostaje rezerwacji. |
| W długiej rozmowie model osiąga zwykły limit kontekstu. Właściciel zmienia termin, gdy trwa logowanie. | Po standardowym skróceniu historii bot zachowuje korektę i ustalenia drugiego tematu. Sejf nie powoduje dodatkowego skrócenia. W podsumowaniu nie ma prywatnych wartości. |
| W rozmowie przeplatają się podróż prywatna i służbowa. Po skróceniu historii użytkownik zmienia dane do faktury tylko dla jednej rezerwacji. | Każdy hotel otrzymuje właściwy zestaw pól. Losowych wartości testowych z sejfu nie ma w kontekście modelu, historii, logach ani obrazach przekazanych botowi. |
| Bot przygotował formularz, a właściciel odwołał zgodę na telefonie przed wysłaniem. | Po wznowieniu lub restarcie nie dochodzi do wysłania. Właściciel widzi przyczynę w rozmowie. |
| Strona zmienia adres odbiorcy lub próbuje uzyskać dodatkowe pola. | Nowy odbiorca nie otrzymuje danych. Bot wskazuje zmianę i może kontynuować pozostałą część zadania. |
| Bank przyjął płatność, lecz połączenie zostało przerwane. Potwierdzenie wróciło dwukrotnie. | Operator rejestruje jedno obciążenie, a użytkownik dostaje jedno potwierdzenie przypisane do właściwej rezerwacji. |

## Co oznacza dostęp do komputera

Użytkownik ma móc zlecić pracę wymagającą konkretnej aplikacji, pliku lub zalogowanego konta na udostępnionym urządzeniu. Sam określa, z których zasobów wolno korzystać. Oczekuje, że asystent nie przerwie mu pracy ani nie przejmie niespodziewanie myszy i klawiatury.

Gdy potrzebny komputer jest niedostępny, pozostała praca powinna postępować. Po odzyskaniu dostępu asystent kontynuuje zadanie w nadal dozwolonym zakresie. Pytanie, czy każdy bot potrzebuje własnego komputera, pozostawiamy otwarte.

## Jak ocenimy sukces

**Główna miara to odsetek zleceń zakończonych sprawdzalnym wynikiem bez zbędnego powrotu użytkownika.** Dla porównywalnych zadań liczymy, w ilu przypadkach udało się osiągnąć uzgodniony cel bez przypominania o pracy, ponawiania tej samej decyzji lub ręcznego wznawiania po logowaniu. Do porównania włączamy także zlecenia, które utknęły. Potrzebne logowanie lub rzeczywisty wybór użytkownika są uzasadnionymi przerwami.

### Miary uzupełniające

- **Czas użytkownika** — ile minut aktywnej obsługi wymaga zadanie od zlecenia do odbioru.
- **Samodzielność** — ile zadań po odzyskaniu dostępu dochodzi do końca bez wiadomości „kontynuuj”.
- **Wiarygodność** — ile zadań oznaczonych jako ukończone faktycznie osiągnęło cel. Samo przekazanie pracy do wykonania nie wystarcza.
- **Zaufanie** — czy pojawiają się działania poza zakresem, powtórzone operacje lub skutki bez wymaganej zgody. Każdy taki przypadek wymaga wyjaśnienia.
- **Wartość w codziennym użyciu** — czy po pierwszym udanym zleceniu użytkownicy wracają z kolejnymi sprawami i powierzają Canopy zadania cykliczne.

Najpierw ustalimy punkt odniesienia dla tych samych typów zadań. Dopiero wtedy wyznaczymy cele liczbowe. Przy ocenie poszczególnych zmian stosujemy [kryteria przeglądu od polecenia do wyniku](ui-review.md#od-polecenia-do-wyniku).
