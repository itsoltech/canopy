# Projekty, wątki i wątki boczne

Status (2026-12-29, kod źródłowy). W webie, Desktopie, na iOS i Androidzie można
[odłączyć wątek od źródła](#odłączanie-wątku) i ponownie go połączyć.
Dostępność zależy od [wydania](release.md).

Status (2026-12-29, kod źródłowy). [Fork od tury](#fork-od-tury-fork-from-here)
korzysta z modelu wybranego w kompozytorze, także przed wysłaniem wiadomości.
Dostępność zależy od [wydania](release.md).

Status (2026-12-26, kod źródłowy). W webie i Desktopie oraz na iOS i Androidzie
[Use again](#ponowne-użycie-polecenia) pozwala połączyć instrukcje z kilku tur.
[Lista wątków i wyszukiwanie](#filtr-menu-i-archiwum) domyślnie pomijają wątki Autoresearch.
Opcja **Tips and examples** na koncie steruje [podpowiedziami po odpowiedzi](#kolejny-krok-po-odpowiedzi).
Kompozytor pokazuje dostęp agenta i grupuje dodatkowe opcje modelu. W [Today](#przegląd-dnia) karty z ikonami grupują aktywność i plan dnia. Można tam też wrócić do szkicu w wybranym projekcie.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-23, kod źródłowy). [Fork od tury](#fork-od-tury-fork-from-here) działa również po użyciu
sekretu projektu w wątku Codexa. Dostępność zależy od [wydania](release.md).

Status (2026-12-20, kod źródłowy). Web, Desktop, iOS i Android grupują wątki w sekcji
[Not started by you](#not-started-by-you) według bota lub wątku źródłowego.
[Archiwizacja](#archiwizacja-i-przywracanie-powiązanych-wątków) wątku głównego obejmuje również uruchomione
z niego wątki na innych workerach tego samego gatewaya. Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-16, kod źródłowy). Po szybkim Stop w Claude można przywrócić ostatnią
wiadomość do edycji także wtedy, gdy poprzednia tura nie zapisała punktu cofnięcia.
Wymaga to potwierdzenia granicy przez workera. Dostępność zależy od [wydania](release.md).

Status (2026-12-15, kod źródłowy). W webie i Desktopie panel modelu Claude
pokazuje domyślne uprawnienia wątku niezależnie od trybu bieżącej tury i szkicu. [Szczegóły](ui-api.md#wybory-następnej-tury)

Status (2026-12-13, kod źródłowy). iOS i Android obsługują plan dnia,
wyszukiwanie wiadomości projektu, rozpoczynanie pracy ze zgłoszenia i PR-u
oraz powrót do powiązanych wątków przez [menu Tools](mobile.md).

Status (2026-12-12, kod źródłowy). W [szczegółach zgłoszenia](#historia-pracy-przy-zgłoszeniu) można wrócić do powiązanych wątków, również po archiwizacji.

Status (2026-12-12, kod źródłowy). W webie i Desktopie można [wyszukać wypowiedź w projekcie](#wyszukiwanie-wiadomości-w-projekcie)
i przejść do niej także w starszej części rozmowy.

Status (2026-12-05, kod źródłowy). Właściciel może włączyć dla projektu kontrolę kompletności wyniku ze sprostowaniem lub ograniczoną weryfikacją. [Kontrola zakończenia](finish-check.md)

Status gałęzi rozwojowej (2026-12-12). W panelu Threads w webie i Desktopie
tytuły wątków są wyrównane do nazw grup. Krótkie wiersze pokazują skrót Archive lub Unarchive obok menu, z osobnymi polami kliknięcia.
Gałąź ma pierwszeństwo przed nazwą komputera. Gdy brakuje miejsca, zostaje ikona
komputera, a pełną nazwę można odczytać w podglądzie. Wysokość wiersza się nie zmienia.
[Wiersz wątku](#wiersz-wątku) · [Menu i archiwum](#filtr-menu-i-archiwum)

Status gałęzi rozwojowej (2026-12-07). **Review in thread** na stronie
pull requestu w webie i Desktopie otwiera nowy wątek z gotową wiadomością
i po jego utworzeniu linkuje do niego PR.
[Nowy wątek z pull requestu](#nowy-wątek-z-pull-requestu)

Status gałęzi rozwojowej (2026-12-07). **Start thread** na stronie
zgłoszenia w widoku Issues w webie i Desktopie otwiera nowy wątek z
`Work on` i zgłoszeniem w pasującym workspace'ie albo z wyborem projektu.
[Nowy wątek z issue](#nowy-wątek-z-issue)

Status gałęzi rozwojowej (2026-12-05). Nagłówek otwartego aktywnego wątku
w webie i Desktopie ma bezpośrednią akcję **Archive**. W wąskim widoku ma
postać przycisku ikonowego. Akcja respektuje ustawienie potwierdzenia
archiwizacji i udostępnia **Undo**. [Menu i archiwum](#filtr-menu-i-archiwum)

Status gałęzi rozwojowej (2026-12-04). Przycisk **New thread** w sidebarze web i desktop
wstępnie wybiera projekt otwartego wątku lub strony projektu.
[Wiersz wątku](#wiersz-wątku)

Status gałęzi rozwojowej (2026-12-03). Worker rozpoznaje komunikat Antigravity
o wyczerpaniu limitu także przy zwykłym zakończeniu tury przez ACP.
[Wznowienie po resecie limitu](#wznowienie-po-resecie-limitu)

Status gałęzi rozwojowej (2026-12-03). Doradca Codex zwraca gotową odpowiedź
również wtedy, gdy worker nie zdoła usunąć katalogu tymczasowego.
[Adapter Codexa](codex-adapter.md)

Status gałęzi rozwojowej (2026-12-03). Kompozytor web i desktop pokazuje listę
modeli doradcy po otwarciu pickera. **Configure advisor** otwiera ustawienia
w tym samym panelu. [Doradca wątku](#doradca-wątku)

Status gałęzi rozwojowej (2026-12-02). Dla modelu doradcy można wybrać poziom
rozumowania w kompozytorze, ustawieniach i szczegółach wątku.
[Doradca wątku](#doradca-wątku)

Status gałęzi rozwojowej (2026-12-01). Co sekundę gateway sprawdza w indeksie SQLite terminy wybudzenia wątków właściciela. Otwiera transakcję zapisu po znalezieniu zaległego terminu i ponownie sprawdza go w transakcji. [Usypianie](#usypianie)

Status (2026-12-01). Przy aktualizacji osi czasu, odczycie odziedziczonych tur
forka, kolejki i historii dla dostawcy gateway odczytuje źródło każdej wybranej
tury po jej identyfikatorze. SQLite korzysta przy tym z indeksu tur. Dla forka
wyszukiwanie obejmuje wątki źródłowe do punktu dziedziczenia.

Status (2026-11-30). Web i desktop zachowują projekt i worker otwartego formularza
**New thread** podczas aktualizacji listy wątków, ustawień i dostępności komputerów.
Klient zapamiętuje projekt wybrany w pickerze albo użyty przy lokalnym przygotowaniu
wysłania pierwszej wiadomości, w profilu klienta dla danego gatewaya.

Status (2026-11-29). W web i desktop akcja **New thread** przy wyszukiwarce wątków
ustawia fokus w polu wiadomości, gdy formularz jest gotowy. [Wiersz wątku](#wiersz-wątku)

Status (2026-11-29). Web, desktop, iOS i Android pozwalają włączyć automatyczną
archiwizację bezczynnych wątków w Settings → Threads → Archiving.
[Okres bezczynności](#automatyczna-archiwizacja-po-okresie-bezczynności)

Status gałęzi rozwojowej (2026-12-02). Konsultacja doradcy ma wspólny limit 8 minut
na wszystkie rundy. Codex i Claude czekają na wynik `ask_advisor` do 8 minut i 30 sekund.
[Doradca wątku](#doradca-wątku)

Status (2026-12-01). Agent z dostępem do doradcy otrzymuje wskazówkę, kiedy
wywołać `ask_advisor`. Doradca może sprawdzać kod oraz oceniać plan, zmiany i końcową odpowiedź.
Istotne ustalenie przeglądu zmian lub odpowiedzi może wznowić agenta w tym samym wątku.
Doradcę można wybrać dla wszystkich projektów, wskazanych projektów albo
jednego wątku. Kompozytor web i desktop pozwala zmienić doradcę trwającego
wątku i otworzyć jego konsultację. [Doradca wątku](#doradca-wątku)

Status (2026-11-28). Kontynuacja po usunięciu worktree uruchamia skonfigurowanego
agenta ACP w nowej sesji i nowym katalogu. [Kontynuacja po usunięciu worktree](#kontynuacja-po-usunięciu-worktree)

Status (2026-11-29). Nowy wątek może przyjąć rolę projektu z własnymi instrukcjami, modelem i poziomem rozumowania. Gateway utrwala rolę na czas życia wątku. [Role projektu](agent-bus.md#role-projektu)

Status (2026-11-28). W trakcie rozmowy można zmienić profil albo dostawcę na tym
samym workerze. Wysłanie wiadomości zatwierdza wybór. Po wyczerpaniu limitu
**Continue with…** wiąże kontynuację z przerwaną turą. [Zmiana dostawcy](thread-provider-switching.md)

Status (2026-11-28): w web i desktopie menu wątku głównego ma **Move to another worker…**, które
przenosi wątek z sesją dostawcy i plikami na inny worker gatewaya ([thread-transfers.md](thread-transfers.md)).

Status (2026-11-27): web, desktop, iOS i Android pozwalają ustawić sekcję Working
na górze lub na dole aktywnej części listy wątków. Domyślna pozycja to dół.

Status (2026-11-26): w web i desktop gałąź wątków bocznych rozwija się i zwija
przez animację toru siatki CSS bez synchronicznego pomiaru wysokości. Przy
włączonym ograniczeniu ruchu gałąź przełącza się od razu.

Status (2026-11-26): agent może uruchomić samodzielny wątek główny w wybranym
projekcie i na wybranym workerze, podając ich nazwy. [Szyna agentów](agent-bus.md#uruchamianie-samodzielnych-wątków)

Status (2026-11-25): ustawienia listy wątków i potwierdzeń są w Settings → Threads.
W webie i na desktopie otwiera je zakładka **Thread list**.

Status (2026-11-25): w sidebarze web i desktop grupy projektu i worktree mają
osobne miejsce między prowadnicą a tytułem na ikonę aktywności i licznik zadań w tle.

Status (2026-11-25): Working i Snoozed w pasku bocznym zachowują stan rozwinięcia
po powrocie z Bots i po ponownym uruchomieniu klienta web, desktop, iOS lub Android.

Status (2026-11-24): nowy wątek z pierwszą wiadomością zachowuje stan startu
między przygotowaniem sesji a przekazaniem tury workerowi.

Status (2026-11-24): web, desktop, iOS i Android rozdzielają sekcje Working i Snoozed liniami
w nagłówkach i przygaszają uśpione wątki.

Status (2026-11-24): w menu wątku w web i desktop można uśpić wątek na godzinę
jednym kliknięciem lub wybrać inny termin z podmenu. Przycisk i strzałka mają
wspólne podświetlenie wiersza.

Status (2026-11-24): w sidebarze web i desktop inicjały oraz logotypy projektów
mają ten sam rozmiar co na przycisku pickera projektów w kompozytorze.
Wskaźnik aktywności głównego wątku również ma 16 px. Znak projektu i wskaźnik
dzieli od nazwy projektu 6 px.

Status (2026-11-24): w web, desktop, iOS i Androidzie zakładki Threads i Bots pokazują liczbę
elementów, które właśnie pracują. Threads pokazuje niezobaczone wyniki przy wątkach na liście.

Status (2026-11-24): w web i desktop oznaczenie wyniku w sidebarze znika po
potwierdzeniu odczytu widocznego końca rozmowy.

Status (2026-11-24): `switch_worktree` przenosi kolejne tury Codexa i Claude do innego checkoutu w tym samym workspace.

Status (2026-11-24): w web/desktop ustawienia archiwizacji są w zakładce **Archiving** sekcji Threads.
Fork użytkownika zachowuje zapisany tryb uprawnień wątku źródłowego, także Full access.

Status (2026-11-23): na stronie projektu (web, desktop: Projects; iOS i Android: Settings → Projects) można zmienić kolor istniejącego projektu. **Use automatic color** przywraca dobór z nazwy.
Zapisany kolor jest wspólny dla widoków projektu i urządzeń właściciela.

Status (2026-11-23): widok Threads w web i desktop filtruje listę także po workerach.
Wybór działa razem z projektami i wyszukiwaniem oraz obejmuje Snoozed i archiwum.
Fork wątku Codexa jest dostępny zaraz po przywróceniu z archiwum.

Status (2026-11-22): wątki projektowe Claude, Codex i Grok mogą korzystać
z [pamięci projektu i workera](agent-memory.md). Web i desktop pozwalają przypisać
własną politykę sieci poleceń w trybie [Sandbox](sandbox-profiles.md).
Na iOS i Androidzie „New thread” jest na końcu wiersza wyszukiwania wątków.
Web i desktop pokazują skróty „New thread” w nagłówkach projektów i worktree po najechaniu
kursorem lub ustawieniu fokusu klawiaturą. Na ekranach dotykowych skróty są stale widoczne.

Status (2026-11-21): zaimplementowane, w tym usypianie wątków w web/desktop i mobile,
spójne nagłówki oraz płynne rozwijanie i zwijanie sekcji Snoozed i Working w web/desktop,
pierwszeństwo jawnie zapisanych uprawnień wątku przed historią tur
oraz zapis uprawnień Codexa na kolejne tury z kompozytora web/desktop,
ukrycie Full auto dla Claude na natywnym Windowsie, trwały wpis wątku przed przygotowaniem nowego worktree,
propagacja odmowy prędkości do błędu celu,
wybór prędkości dostawcy oraz stan tylko do odczytu po usunięciu worktree
i kontynuacja w nowym wątku z nowym worktree oraz uprawnienia wątku w karcie hover oraz automatyczna archiwizacja po merge PR-ów
z nadpisaniami projektu i wątku (przełącznik w szczegółach także na mobile),
zamykanie zasobów przy archiwizacji i współbieżny zapis zdarzeń wątku bocznego podczas archiwizacji rodzica,
retencja archiwum wstrzymywana przy wyłączonym module Threads, grupowanie
pracujących drzew z nieprzeczytanymi wynikami wcześniejszych tur lub zakończonych subagentów
wyróżnienie nieotwartych wątków ze szkicem w sidebarze web/desktop oraz
„New thread” obok pozostałych akcji listy wątków.
Web/desktop i mobile mają zwarte karty w grupach projektów, zwijanie projektów i opcjonalne
podgrupy worktree, z ikonami projektów i wcięciami prowadzącymi do wątków.
Ustawienie „Group by” łączy wybór obu poziomów w jednym polu.
W grupowaniu „Project & worktree” hover pokazuje samo menu „…”, z archiwizacją w jego środku.
Stan zwinięcia jest zapisany lokalnie dla urządzenia i gatewaya.
Zmiana na gałęzi rozwojowej (2026-12-01). Ręczne **Delete** jest od razu nieodwracalne.
Opis dotyczy kodu; dostępność nightly/beta/stable określają [wydania](release.md).

Niewysłane szkice synchronizują się automatycznie, są przechowywane przez 30 dni i widoczne wyłącznie na urządzeniach właściciela.

**Execution speed** przy wyborze modelu udostępnia tryby z katalogu konkretnego
modelu i konta: Fast w Claude oraz tryby raportowane przez Codexa, w tym Ultrafast
na uprawnionych kontach. Ustawienie jest niezależne od wysiłku rozumowania.
`Default` dziedziczy ustawienie wątku; `Standard` jawnie wyłącza przyspieszenie.
Wybór jest dostępny przy tworzeniu wątku, w kompozytorze oraz w **Model settings**,
przechowywany w szkicach i odtwarzany z ostatniej tury użytkownika.
Po utracie dostępności trybu pozostaje możliwość wyboru Standard.
Zmiana prędkości w trakcie odpowiedzi jest kolejkowana do osobnej tury.
Szczegóły walidacji i trwałości: [ui-api.md](ui-api.md#szybkość-wykonania).

Niewysłane szkice synchronizują się automatycznie po 1,5 s bez edycji oraz przy
opuszczaniu kompozytora. Inne urządzenie otwarte na tym samym wątku udostępnia
szkic w zakładce kompozytora. Przejęcie przenosi tekst, pliki i cytaty, a źródło
zachowuje późniejsze edycje jako nowy szkic. Zakładka `Drafts` na górnej krawędzi
kompozytora pokazuje liczbę szkiców innych urządzeń dla jego pełnego celu. Rozwija
zwarty panel bez modala; nie pojawia się, gdy nie ma szkiców. Szkice innych wątków
pozostają widoczne przez znaczniki w sidebarze. Szczegóły i zabezpieczenia:
[ui-api.md](ui-api.md#szkice-kompozytora-i-przekazywanie-między-urządzeniami).

## Przegląd dnia

W webie i Desktopie **Today** (`/today`) lub **Go to Today** w palecie
otwiera przegląd pracy z wątków i botów. Widok wymaga włączonych Threads.
Pozostawia dotychczasową stronę startową. Datę wyznacza zegar urządzenia.

Każda sekcja ma własną kartę z ikoną i nazwą. W szerokim oknie aktywność
i plan dnia są obok siebie, a w wąskim karty układają się w jednej kolumnie.
Listy aktywności i harmonogramów pokazują pierwsze cztery pozycje oraz
łączną liczbę przy nazwie sekcji. **Show all** rozwija listę, a **Show fewer** ją zwija.
W wierszach aktywności obok statusu widać znak i nazwę projektu, a strzałka
wskazuje przejście do rozmowy lub szkicu.

- **Needs your attention** prowadzi do pytań i decyzji.
- **In progress** pokazuje bieżącą pracę, a **Completed** dzisiejsze odpowiedzi.
- **Priorities** udostępnia ten sam lokalny plan co lista wątków.
  Przy **Daily target** widać liczbę otwartych priorytetów lub informację o przekroczeniu celu.
  Na liście **Add priority** pod tytułem wątku widać nazwę projektu i datę ostatniej aktywności.
- **Coming up** pokazuje aktywne harmonogramy i pozwala przejść do istniejącego wątku lub edycji zadania. Przy zadaniu tworzącym nowy wątek docelowa rozmowa jeszcze nie istnieje.
- **Continue working** otwiera szkice i przerwane rozmowy.

Gdy w **New thread** jest wiadomość lub załącznik, **Continue draft** i pozycja szkicu
w **Continue working** prowadzą do tego samego kompozytora. Przy wznowieniu
(`/threads/new?resume=1`) klient sprawdza identyfikatory szkicu i wiadomości oraz zakres gatewaya.
Odczytuje zapisane na tym urządzeniu identyfikatory projektu i workspace’u.
Dla wybranego istniejącego worktree może też odtworzyć jego identyfikator.
Po zmianie projektu, workera lub kont aplikacja sprawdza bieżący dostęp.
Brak pasującego miejsca wymaga ponownego wyboru projektu lub workspace’u.
Rozpoczęta wysyłka zachowuje własny cel. Zwykłe wejście w **New thread**
nadal korzysta z ustawień domyślnych.

**Hide from sidebar** ukrywa skrót. Można go przywrócić w **Settings → Appearance → Navigation**.
Opcja **Today priorities** niezależnie steruje sekcją nad listą wątków.

## Sprawdzenie dostępu i powrót po błędzie

W webie i Desktopie w **New thread** wybierz miejsce pracy i komputer (**Computer**). Model, uprawnienia
i **Review access** pozostają widoczne. **Advanced options** grupuje dostępne dla
modelu ustawienia wysiłku, szybkości i doradcę. **Send to agent** wysyła wiadomość
do agenta. Na [iOS i Androidzie](mobile.md#szkice-i-kompozytor) dotknij nazwy modelu,
żeby zmienić model, wysiłek, szybkość lub uprawnienia.
W [przykładach z własnymi materiałami](onboarding.md#przejście-na-własne-dane)
uzupełnij najpierw treść lub dołącz pliki.

Pod pierwszą ukończoną odpowiedzią **Copy answer** widać bez najeżdżania kursorem.
W czasie wprowadzenia i u właściciela bez zapisanych ustawień **Thread details**
jest początkowo zwinięte. Wcześniejszy wybór użytkownika na tym urządzeniu
ma pierwszeństwo.

**Review access** przed wysłaniem pokazuje projekt, komputer, miejsce pracy, model
i uprawnienia. Przy nowym katalogu wyjaśnia, kiedy zostanie utworzony. Rozróżnia
ustawienia kolejnej tury i sterowanie trwającą pracą, polecenia powłoki oraz
ograniczenia profilu piaskownicy. Dostawca modelu może otrzymać wiadomość,
historię, załączniki, odczytane pliki i wyniki narzędzi także w trybie **Read only**.

Lista kont uwzględnia granty projektu albo stan otwartego wątku. Przy braku
wiarygodnych danych klient wyjaśnia ograniczenie lub pozwala ponowić odczyt.
Dostęp do repozytorium GitHub sprawdza się osobno. Panel ma charakter informacyjny.
Gateway nadal sprawdza uprawnienia przy wykonaniu operacji.

Przy problemach z przygotowaniem wątku, przesyłaniem załącznika lub odpowiedzią
agenta klient proponuje następną dostępną czynność. Zależnie od przyczyny można
np. zmienić model, wybrać komputer, zalogować się lub ponowić próbę.
Po przerwaniu połączenia sprawdź najpierw, co agent zdążył wykonać.

## Ponowne użycie polecenia

Pod ukończoną odpowiedzią **Use again** zbiera akcje dostępne dla danej tury.
Do innych formularzy trafia tekst polecenia właściciela. Klient pomija m.in.
polecenia powłoki, wiadomości z załącznikami, cytatami, wzmiankami lub wykrytymi
poświadczeniami. Akcja tworzenia skilla uwzględnia kontekst całego wątku.

Jeżeli ostatnia wiadomość to np. „Skróć i dodaj tabelę”, **Include earlier messages**
pozwala włączyć wcześniejsze polecenia do szablonu, harmonogramu, instrukcji bota
lub kroku automatyzacji. Użytkownik widzi połączony tekst i może go poprawić.
Klient bierze pod uwagę dostępne w otwartym wątku zakończone tury właściciela
do wybranej odpowiedzi włącznie. Pomija treść odpowiedzi agenta, nowsze tury
i wiadomości niespełniające warunków. Wybór samych instrukcji nie uruchamia pracy.
Gdy potrzebny jest opis procedury wynikającej także z odpowiedzi, służy do tego
**Save as skill**.

| Akcja | Co można sprawdzić przed zatwierdzeniem |
|---|---|
| **Save as template** | Nazwa i treść. Usuń dane prywatne. Szablon zapisuje się jawnie w pamięci lokalnej klienta dla danego gatewaya. W **Explore Canopy → Saved templates** można go skopiować, otworzyć jako szkic lub usunąć. |
| **Save as skill** | [Zakres procedury](ui-api.md#skill-z-wątku) dla ostatniej odpowiedzi. Dopiero **Ask agent** wysyła prośbę o przygotowanie skilla. |
| **Schedule** | Wiadomość i harmonogram kolejnych uruchomień w tym wątku. Klient proponuje termin z ostatniego akapitu z rozpoznaną częstotliwością. Dla raportu za ostatnie siedem dni proponuje tydzień także po dołączeniu krótkich poprawek. |
| **Create a bot** | [Stałe instrukcje bota](bots-wizard.md#bot-na-podstawie-polecenia-z-wątku). |
| **Create automation** | Wstrzymany szkic przepływu dla bieżącego wątku. Wybierz wyzwalacz i sprawdź kroki przed zapisem. |

## Kolejny krok po odpowiedzi

W **Settings → Appearance** opcja **Tips and examples** steruje automatycznymi
podpowiedziami na wszystkich urządzeniach połączonych z tym samym kontem.
W nowych instalacjach jest domyślnie włączona. W istniejących pozostaje
domyślnie wyłączona. Po jej wyłączeniu nadal działają **Copy answer**,
**Use again**, **Review skill** i odpowiedzi zaproponowane przez agenta.
Otwarte szkice pozostają dostępne.

W bezczynnym wątku na połączonym workerze Canopy może zaproponować jedną
czynność pod ostatnią ukończoną odpowiedzią. Klient rozpoznaje wybrane polskie
i angielskie sformułowania w poleceniu właściciela. Nie wysyła rozmowy do
dodatkowego modelu. Pierwszeństwo mają gotowe odpowiedzi zaproponowane
przez agenta. Podpowiedź nie pojawia się też przy oczekującej decyzji,
po zmianie polecenia w trakcie tury ani przy braku potrzebnej funkcji.

| Polecenie lub wynik | Co otwiera podpowiedź |
|---|---|
| Niezmieniony przykład z fikcyjnymi danymi | Powrót do [wariantu z własnymi materiałami](onboarding.md#przejście-na-własne-dane). |
| Pojedyncza faktura w załączniku | **Check unpaid invoices** otwiera przykład sprawdzania faktur w wybranym projekcie. |
| Raport za ostatni tydzień | **Repeat weekly** otwiera harmonogram na 4 poniedziałki o 9:00. |
| Podsumowanie wiadomości na Slacku z dostępem do Slack User w bieżącym projekcie lub **No project** | **Repeat daily** otwiera harmonogram na 5 dni o 9:00. |
| Szablon, procedura lub e-mail po spotkaniu | **Reuse this format** otwiera [formularz skilla](ui-api.md#skill-z-wątku) z propozycją zakresu. Po ukryciu podpowiedzi można nadal wybrać **Use again → Save as skill**. |
| Recenzja kodu | **Choose an advisor** otwiera wybór modelu [doradcy](#doradca-wątku). Z wybranym doradcą **Ask the advisor** przygotowuje prośbę o drugą opinię. |
| Poprawka strony sprawdzonej w przeglądarce wątku | **Preview changes** otwiera [Preview](workspace.md#panel-filespreview) tej przeglądarki. |
| Analiza nieudanych kontroli CI | **Investigate future failures** otwiera w Automations szablon **Investigate failed checks** do konfiguracji. |
| Własna preferencja, np. „I prefer short replies.” | **Draft memory note** przygotowuje prośbę o zapisanie preferencji w [pamięci projektu](agent-memory.md#użycie-przez-agenta). Wymaga projektu i uprawnień do zapisu. |

**Settings → Appearance → Navigation → Suggestions for repeated tasks** to
osobne ustawienie urządzenia, domyślnie wyłączone. Wyłączenie **Tips and examples**
wstrzymuje rozpoznawanie i zapis wzorców bez zmiany tego ustawienia.
Gdy obie opcje są włączone, klient uwzględnia wybrane krótkie polecenia
z ukończonych tur w otwieranych wątkach lokalnego projektu. Trzy różne wątki
z podobnym poleceniem w trzy kolejne dni lub ten sam dzień tygodnia przez trzy
tygodnie mogą wywołać propozycję harmonogramu. Klient sprawdza, czy w projekcie
nie ma już podobnego zadania, także wstrzymanego. Jeśli nie uda się pobrać listy,
pomija propozycję wynikającą z historii.

Na urządzeniu pozostają dzień oraz skróty tematu i identyfikatora wątku zależne
od projektu i gatewaya. Historia ma do 64 pozycji. Przy rozpoznawaniu wzorców
klient usuwa wpisy sprzed 28 dni i starsze. Wyłączenie **Suggestions for repeated tasks**
czyści całą historię wzorców na urządzeniu dla tego gatewaya. Funkcja
nie pobiera archiwum i nie zapisuje treści poleceń w tej historii.

W harmonogramie sprawdź wiadomość, godzinę, strefę czasową i liczbę uruchomień.
Początkowo formularz zawiera wysłane polecenie i strefę urządzenia. Można
zmienić również nazwę kanału w treści. Tylko wiadomości bez załączników,
cytatów i wzmianek nadają się do takiego powtórzenia. Dopiero **Schedule**
zapisuje zadanie. Domyślnie wyniki pojawiają się w tym samym wątku.
W **Thread details → Scheduled tasks** można wstrzymać zadanie.

Prośby o drugą opinię i zapis preferencji trafiają do pustego pola wiadomości.
Właściciel może je zmienić przed wysłaniem.

W menu **Tip options** wybierz **Hide this suggestion**, aby ukryć ten rodzaj
podpowiedzi także w innych wątkach na tym urządzeniu dla bieżącego gatewaya.
**Turn off all tips** po potwierdzeniu wyłącza **Tips and examples** na koncie.

## Doradca wątku

**Advisor** określa model, do którego agent prowadzący wątek może skierować
pytanie. Użytkownik może wybrać inny model i profil niż te, na których pracuje
główny agent. Ustawienie **Off** wyłącza konsultacje. Wybór modelu pozwala
agentowi zasięgać rady w razie potrzeby. Opcje automatycznego przeglądu planów i zmian oraz końcowych odpowiedzi
włącza się niezależnie. Istniejące wątki domyślnie zachowują poprzedni zakres przeglądu.

**Reasoning effort** pokazuje poziomy dostępne dla wybranego modelu doradcy.
**Default** stosuje domyślny poziom dostawcy. Wybrany poziom dotyczy ręcznych
konsultacji i automatycznych przeglądów. Wybór innego modelu lub profilu
przywraca **Default**. Zmiana poziomu przy odziedziczonym doradcy zapisuje własne
ustawienie doradcy dla wątku lub projektu.

W **Settings → Threads → New threads** karta **Advisor** zawiera model doradcy,
oba rodzaje przeglądu i wybór projektów. **Restore defaults** na karcie **New threads**
przywraca ogólne ustawienia wątków i zachowuje wybór doradcy oraz jego zakres.
**All projects** obejmuje także przyszłe projekty i wątki prowadzone w **No project**.
Przy **Selected projects** ustawienia obowiązują
w zaznaczonych projektach. **No project** można zaznaczyć osobno. Pusta lista
oznacza, że żaden projekt nie dziedziczy doradcy użytkownika.

Ustawienia projektu mają pierwszeństwo. Przykładowo, żeby korzystać z doradcy
wszędzie poza jednym projektem, wybierz **All projects**, a w ustawieniach wątków
tego projektu na karcie **Advisor** wybierz **Off**. Projekt może też mieć własny
model i tryb przeglądu.
**Use my default** przywraca dziedziczenie zgodnie z aktualnym zakresem.

Przy tworzeniu wątku gateway zapisuje obowiązujący wybór. W web i desktop
przycisk doradcy pozostaje w kompozytorze obok wyboru modelu także podczas pracy
agenta. Pokazuje wybrany model lub **Advisor off**. Po otwarciu widać listę
modeli, wyszukiwanie i opcję **Off**. **Configure advisor** otwiera poziom
rozumowania i przełączniki przeglądów w osobnym widoku tego samego panelu.
Powrót do modeli zachowuje wyszukiwanie i pozycję listy. Zmiany obowiązują od
następnej tury. Ustawienia pokazują też stan ostatniej wczytanej konsultacji
i pozwalają przejść do jej wpisu w historii, również podczas zapisywania ustawień
lub wysyłania wiadomości. W natywnej aplikacji mobilnej ustawienia doradcy są
dostępne w szczegółach wątku.
Wątki boczne i forki dziedziczą zapisany wybór wątku źródłowego.
Historia zachowuje model, który faktycznie uczestniczył w konsultacji.

Narzędzie `ask_advisor` zwraca odpowiedź bezpośrednio agentowi, który zadał
pytanie. W zwykłej turze worker podpowiada agentowi, żeby poprosił o ocenę, gdy
wybiera między rozwiązaniami o istotnych zaletach i wadach, diagnoza pozostaje
niepewna lub zmiana niesie znaczne ryzyko regresji. Wskazówka obowiązuje także
przy wyłączonym automatycznym przeglądzie.

Opcja **Review plans and changes automatically** uruchamia przegląd opublikowanego planu
lub zmian w plikach zgłoszonych przez adapter. **Review final answers** uruchamia przegląd
po końcowej odpowiedzi agenta, także w turze poświęconej tylko diagnozie. Worker przekazuje cel
zadania, odpowiedź i ograniczony materiał z wykonania narzędzi. Gdy włączono obie opcje,
końcowy przegląd może objąć odpowiedź i zmiany w jednej konsultacji. Aktualizacja listy zadań
sama nie rozpoczyna przeglądu.

Konsultację wykonuje worker przez wybrany profil Claude, Codex albo Grok.
Worker stosuje jeden limit 8 minut na ręczną konsultację lub automatyczny przegląd,
wliczając wszystkie rundy generowania i odczyty plików. Codex i Claude mają dodatkowe
30 sekund na odebranie wyniku `ask_advisor`. Codex ustawia ten limit dla całego
serwera `canopy_connectors` w wątku z doradcą.

Doradca może poprosić workera najwyżej dwa razy na konsultację o odczyt pliku,
listę ścieżek pasujących do wzorca lub wyszukanie dosłownego tekstu. Wynik zawiera
ścieżki, a przy odczycie i wyszukiwaniu
także numery linii. Worker sprawdza pliki źródłowe, dokumentację i konfigurację w katalogu
roboczym Git wątku. Pomija m.in. pliki ignorowane i ukryte, dane poufne, pliki generowane
i dowiązania. Gdy adapter Codexa potwierdzi uprawnienia bieżącej tury, doradca może
sam wskazać plik. Na Windows taki dostęp wymaga trybu **Full access**, ponieważ sandbox może
działać na osobnym koncie systemowym. W pozostałych przypadkach worker udostępnia tylko plik, którego treść
nadal odpowiada pełnemu wynikowi wbudowanego narzędzia `Read` z tej samej tury.
Własny profil sandboxa lub ograniczenia narzędzi roli wyłączają inspekcję.

Rozwinięcie wpisu w historii pokazuje pytanie lub przedmiot przeglądu i odpowiedź.
Worker współdzieli konsultację tego samego materiału w obrębie tury.
**No findings** oznacza ukończony przegląd bez uwag, a **Minor issue** zapisuje
drobną uwagę w historii. **Concern** i **Blocker** oznaczają ustalenia wymagające działania.
Takie ustalenie z przeglądu zmian lub końcowej odpowiedzi może uruchomić
**Advisor review follow-up** w tym samym wątku. Agent sprawdza ustalenia, może
poprawić istotne problemy w granicach dotychczasowego zadania i zdaje sprawę
z wyniku w rozmowie. Gateway zapisuje uwagi razem z turą kontynuacji. Tura
czeka w kolejce także wtedy, gdy nowsza tura już działa. Zachowuje limit
uprawnień tury źródłowej. Po nowszym poleceniu użytkownika, zmianie gałęzi lub worktree albo pobraniu zmian przez **Pull**,
agent tylko podsumowuje uwagi w trybie **Read only**. Taka tura może odczytywać
dane, ale nie może zlecać dalszych zadań ani zapisywać danych przez konektory.
Jeśli kontynuacja nie może wystartować albo zakończy się bez odpowiedzi agenta, Canopy pokazuje dostępne
ustalenia w rozmowie, także przy zwiniętej sekcji **Worked for**. Kontynuacja sama nie uruchamia
kolejnego automatycznego przeglądu. Istotna uwaga z przeglądu planu trafia do następnej
zwykłej tury. Archiwizacja zatrzymuje oczekującą pracę wątku.

## Nowy wątek boczny w webie

„New side thread” z panelu szczegółów, menu wątku i palety poleceń otwiera
`/threads/[id]/new-side-thread`. Widok używa tego samego `ComposerBox`, `ModelControls`
i `PermissionPicker` co nowy wątek. Fokus trafia do wiadomości; Escape oraz „Back”
wracają do wątku głównego. Escape w otwartym pickerze najpierw zamyka picker.
Szkic bierze tryb uprawnień wątku głównego. Jeśli wątek główny ma Full access,
szkic zaczyna w trybie Sandbox.

**Tryby uprawnień** (`PermissionPicker`, „Permissions…”, domyślne wątków): Ask first, Accept edits,
Read only, Sandbox i Full access (bez pytań i bez sandboxa,
[protocol.md](protocol.md#modele-effort-i-steer)). Sandbox automatycznie zatwierdza komendy
w sandboxie workspace'u. Gdy celem jest Claude na natywnym Windowsie, kompozytory,
dialog uprawnień i edytor harmonogramu web/desktop nie oferują trybu Sandbox.
Nowy wątek, wątek boczny i ustawienia harmonogramu dla tego celu używają Ask first,
jeśli wybór lub domyślna wartość wskazuje Sandbox. Istniejący wątek z zapisanym trybem Sandbox
nadal pokazuje swój tryb i informuje, że polecenia powłoki wymagają zgody.
Przy nieustalonym celu opis trybu Sandbox informuje o ograniczeniu na Windows.
Full access ma kolor rose i ikonę `shield-off`
(pigułka kompozytora, panel, hover card, `PermissionModeTitle` z odznaką „No sandbox”). Każdy wybór
Full access w pickerze i w domyślnych wątków potwierdza dialog „Turn on full access?”
(`FullAccessConfirm`); w „Permissions…” potwierdzeniem jest przycisk „Turn on full access” zamiast
„Save”.
Po jawnym zapisie domyślnego trybu wątku nowa wiadomość bez wyboru w szkicu dziedziczy
zapisany tryb. Tryb widoczny w historii pozostaje trybem tamtej tury. Kompozytor może
wybrać inny tryb pojedynczej wiadomości, a steer korzysta z uprawnień działającej tury.

W otwartym wątku Claude paleta poleceń (domyślnie ⌘K na Macu, Ctrl+K na pozostałych
komputerach) → **Permissions…** pozwala zapisać tryb dla nowych tur. Wybór **Full access**
wymaga potwierdzenia **Turn on full access**. Nie zmienia to działającej tury.
W panelu modelu i przy oczekującej zgodzie „Thread default” pokazuje to ustawienie.
Wybór trybu w samym panelu modelu dotyczy wiadomości, a przy zmianie na żywo
także działającej tury Claude. „Now” oznacza tę turę, a „Next” następną wiadomość
do kolejki. „Unknown” przy „Now” oznacza brak informacji o trybie tej tury,
np. gdy Claude sam wznawia pracę po zadaniu w tle. Prośby o zgodę pozostają aktywne.

Subagent uruchamiany narzędziem dziedziczy tryb właściciela, także Full access.
W web/desktop Settings → Threads → Sandbox and subagents → Subagents pozwala wybrać **Same as parent** (domyślnie) lub stały tryb,
który nie przekroczy uprawnień rodzica. Gateway zapisuje rozstrzygnięty tryb na dziecku;
późniejsza zmiana rodzica nie zmienia istniejących dzieci. Tryb tury może ograniczyć
dziedziczenie poniżej domyślnego trybu wątku. Ograniczenie Full access przez komputer
do Full auto ma wyjaśnienie w panelu szczegółów web i mobile. Szczegóły: [agent-bus.md](agent-bus.md).

Breadcrumb nad stroną pokazuje projekt, wątek główny (link) i „New side thread”; „Same directory on …” podaje komputer.
Długie nazwy są ucinane; podpowiedź pokazuje pełny komputer, projekt, katalog i gałąź worktree.
Projekt, komputer, workspace, worktree oraz gałąź bazowa nie mają pickerów: ten przepływ
zawsze używa miejsca wątku głównego. Dostawca i instancja pochodzą z rodzica także w BFF;
picker modelu oferuje tylko modele tej instancji. Wysiłek i uprawnienia można zmienić.

Przełącznik „Use main thread history” jest domyślnie włączony i kontynuuje historię
do ostatniej zakończonej tury rodzica. Wyłączenie zaczyna od samego zadania.
Tytuł jest generowany jak w zwykłym wątku. Wiadomość, wzmianki i załączniki trafiają
do wspólnego `CreateThread`; zgody i lineage nadal egzekwuje gateway.

## Sugestia nowego wątku

Status (2026-12-26, kod źródłowy). Web i desktop pokazują jedną sugestię z GitHuba lub Lineara nad pustym
kompozytorem nowego wątku w lokalnym projekcie. Funkcja jest domyślnie wyłączona.
Dostępność w kanałach opisuje [release.md](release.md).

W **Projects → projekt → Threads → New thread suggestions** (mobile: Settings → Projects) można włączyć GitHub dla
repozytorium wybranego workspace’u oraz wskazać konto i identyfikator projektu Linear.
Po błędzie weryfikacji projektu formularz pokazuje komunikat przy polu UUID i zachowuje
wybrane konto oraz wpisany identyfikator.
Canopy wybiera spośród otwartych zadań przypisanych do połączonego konta i daje pierwszeństwo
pilnym zadaniom Linear. Pomija zgłoszenia wymienione w oczekujących i uruchomionych turach.
Przy kontynuacji uwzględnia ostatnią wiadomość, która wskazała zgłoszenie.
Nagłówek pokazuje tytuł zgłoszenia i źródło. **Use suggestion**
wstawia edytowalną wiadomość z referencją `#`. Dopiero wysłanie wiadomości tworzy wątek.
Przy istniejącym szkicu i przy braku wyniku ekran pokazuje zwykły nagłówek. Tekst zmienia się
z krótkim rozmyciem i zanikiem w obszarze o stałej wysokości. Przy ograniczonym ruchu
zmiana następuje od razu. Gdy projekt korzysta z sugestii, nagłówek zachowuje miejsce
również podczas pobierania zgłoszenia i wpisywania tekstu. Bez sugestii w niskim,
wąskim oknie zwykły nagłówek jest dostępny tylko dla czytników ekranu. Nad polem
wiadomości nadal widać informację o prywatności przed pierwszym wysłaniem.
[Zakres odczytu](connectors.md#źródła-sugestii-nowego-wątku).

## Nowy wątek z pull requestu

**Review in thread** zapisuje jednorazowy zasiew (`newThreadSeed`) i
otwiera `/threads/new` z projektem i workspace’em repozytorium na komputerze
PR-u. Przy kilku workspace’ach akcja jest menu miejsc. Strona nowego wątku
pobiera zasiew, gdy kompozytor i szkice są gotowe. PR z lokalnego gatewaya
z wybranym kontem trafia do wiadomości jako `Review ` i wzmianka
(`useIssueSuggestion(issue, lead)`, domyślnie `Work on `), bo gateway
sprawdza dostęp do wzmianki tym kontem. PR z połączonego komputera albo bez
konta dostaje edytowalny tekst `Review <adres PR-u>` (`useSeedText`). Gdy
kompozytor ma już tekst lub wzmianki, prefiks jest pomijany.

Zamiar linkowania (adres PR-u i workspace’y jego repozytorium) trafia do
`sessionStorage` w zakresie szkiców i zostaje przy szkicu nowego wątku także
po opuszczeniu strony. Tuż przed wysłaniem formularza (`onsending`, po
przygotowaniu załączników, przed `POST /api/thread-creations`) web sprawdza,
czy szkic nadal zawiera wzmiankę lub adres dokładnie tego PR-u (repozytorium
i numer, bez dopasowania fragmentu, np. `#12` w `#123`) i czy wybrany workspace należy
do tego repozytorium na komputerze PR-u. Jeśli nie, zamiar znika. W przeciwnym
razie zostaje zapisany pod `clientRequestId` zgłoszenia, a szkic zachowuje
swój zamiar do czasu utworzenia wątku. Odmowa BFF albo nieudane tworzenie
usuwa tylko zamiar zgłoszenia, więc ponowne wysłanie szkicu nadal linkuje PR.
Po gotowości szkiców danego zakresu gatewaya web wznawia zapisane zamiary na
każdej stronie, także po przeładowaniu `/threads/[id]`. Gdy zgłoszenie poda
identyfikator wątku, web zapisuje go przy zamiarze i wywołuje
`LinkThreadPullRequest`. Zamiar znika dopiero po zakończeniu linkowania.
Każdy krok linkowania sprawdza, czy zakres gatewaya jest nadal ten, w którym
zamiar zapisano. Po zmianie zakresu linkowanie czeka na powrót tamtego
gatewaya, a zamiar zostaje pod jego kluczem. Link już widoczny w wątku jest
pomijany. Konflikt rewizji (409) daje jedną ponowną próbę. Błąd linkowania nie
cofa wątku: komunikat **Couldn't link the pull request** wskazuje panel Pull
requests wątku. Zapisane zamiary wygasają po dobie. Przy wyłączonym module
Threads akcja jest nieaktywna.

## Nowy wątek z issue

**Start thread** w `IssueDetail` korzysta z tego samego zasiewu
(`newThreadSeed`) co pull request i otwiera
`/threads/new?project=&workspace=` workspace'u dopasowanego do zgłoszenia.
Przy kilku dostępnych workspace'ach akcja jest menu **Start thread in**,
a sekcja **Start a thread** ma przycisk w każdym wierszu. Zgłoszenie bez
dopasowania ma **Choose project**, które otwiera `/threads/new` bez projektu.

Zgłoszenie trafia do wiadomości jako `Work on ` i
wzmianka z `accountId` źródła, które dopasowało workspace (`source` albo
`otherSources`), bo gateway sprawdza przy tworzeniu wątku dostęp tym kontem.
Na połączonym komputerze konto i workspace muszą wskazywać ten sam dom
co zgłoszenie. Gdy nie można wybrać takiego konta lub użytkownik wybiera
**Choose project**, kompozytor wstawia edytowalny tekst `Work on <klucz>: <tytuł> (<adres>)` (`useSeedText`).
Worker offline, projekt nieznany temu gatewayowi, wyłączony moduł Threads
albo konto lub komputer zgłoszenia, których ostatni odczyt listy nie objął,
blokują start i podają powód.

Zasiew zna zakres gatewaya (`clientPreferencesScope`) i docelowe `project`
oraz `workspace` (dotyczy też **Review in thread**). Strona nowego wątku
bierze go tylko przy tym samym zakresie i tych samych parametrach adresu.
Zasiew znika przy zmianie lub utracie zakresu, parowaniu, nawigacji
zakończonej poza `/threads/new` oraz po opuszczeniu tej strony przed jego
użyciem.

## Historia pracy przy zgłoszeniu

Wybierz zgłoszenie w **Issues**, użyj **Start thread** w pasującym projekcie
i wyślij wiadomość ze wzmianką. Możesz też wybrać zgłoszenie przez `#`
w istniejącym wątku. Po przyjęciu wiadomości przez gateway sekcja **Linked
threads** pokazuje wątek, jego stan, projekt, znaną gałąź i powiązane PR-y
z wynikiem CI. **Continue** otwiera tę samą rozmowę. **View thread** otwiera
archiwum, skąd **Unarchive** przywraca możliwość pisania.

Kolejne wzmianki w tym samym wątku dają jeden wiersz. Zwykły tekst, adres,
wzmianka o PR, niewysłany szkic i anulowana wiadomość nie tworzą powiązania.
Usunięcie ostatniej wzmianki z kolejki usuwa wiersz, o ile nie ma innej
wiadomości z tą wzmianką. Canopy nie zmienia zgłoszenia w trackerze.
[Zakres dostępu](connectors.md#lista-zgłoszeń-właściciela)

## No project — rozmowy na maszynie

Pierwsza pozycja pickera projektu na ekranie „What should we work on?” to **No project**
z przerywaną kwadratową ikoną. Wystarczy wybrać worker oraz zwykłe ustawienia agenta, modelu,
wysiłku i uprawnień. Można zacząć bez żadnego zwykłego projektu i bez konfigurowania katalogów
workera. Worker offline pozostaje widoczny, ale kompozytor czeka na jego połączenie.

Przy `CreateThread` worker tworzy katalog
`<data_dir>/scratch/<user-id>/<thread-id>` i uruchamia w nim agenta.
UUID zapewnia stałą, bezpieczną nazwę: zmiana tytułu nie zmienia katalogu. Nowe katalogi na POSIX
mają uprawnienia `0700`. Worker sprawdza rzeczywiste ścieżki oraz odrzuca symlinki w zarządzanym
poddrzewie scratch, zanim utworzy ich dzieci. Istniejące stare katalogi scratch pozostają użyteczne
pod zapisanym cwd; zmiana bazy nie przenosi plików.

Wątki boczne, także `spawn_thread`, oraz forki zachowują cwd rodzica lub źródła. Nowe niezależne
rozmowy i kolejne wykonania harmonogramu dostają osobne katalogi. Pełną ścieżkę pokazuje panel
szczegółów; można ją skopiować z menu. Archiwizacja, usunięcie w UI i zakończenie pracy nie usuwają
plików. **Brak automatycznego czyszczenia**: użytkownik usuwa katalog ręcznie dopiero wtedy,
gdy żaden fork ani wątek boczny nie potrzebuje plików.

Sidebar, filtr projektów, hover card i paleta poleceń pokazują „No project” oraz tę samą ikonę.
W web/desktop Settings → Threads → New threads → „Project and worker” pozwala wybrać worker w grupie „No project”.
Systemowy projekt nie występuje na liście Projects. Harmonogram nowego wątku pozwala
wybrać „No project” i konkretny worker. Boty również mogą wskazać tę pozycję i workspace
workera przez `list_projects` oraz `start_thread`.

Przed wysłaniem pierwszej wiadomości katalog scratch jeszcze nie istnieje, więc lista plików
we wzmiankach jest pusta. Katalog komend i umiejętności pochodzi wtedy z katalogu domowego
workera; po utworzeniu wątku katalog i wyszukiwanie plików używają jego dokładnego cwd.

## Wiersz wątku

„New thread” jest ostatnią akcją w wierszu wyszukiwania wątków w web, desktop,
iOS i Androidzie. Na telefonie i tablecie jest bezpośrednio obok filtra projektów.
W web i desktop może je rozdzielać „Add project”. Akcja otwiera formularz nowego
wątku, a filtr projektów ogranicza widoczną listę.
W web i desktop formularz wybiera projekt otwartego wątku lub strony projektu,
jeśli jest dostępny. Bez projektu w aktywnym widoku obowiązują zwykłe preferencje
kompozytora, w tym wybór ostatnio używanego projektu.
W web i desktop akcja ustawia fokus w polu wiadomości także wtedy, gdy formularz
jest już otwarty. Jeśli w czasie oczekiwania użytkownik przeniesie fokus, pozostaje
on w wybranym miejscu.

Domyślny wiersz w sidebarze ma trzy linie o stałej wysokości. Pokazują kolejno projekt
ze statusem, tytuł i metadane. W webie i Desktopie metadane zaczynają się od gałęzi.
Gdy obok niej na komputer i katalog zostaje mniej niż 3,5 rem, widać tylko ikonę
komputera. Nazwa pozostaje dostępna w podglądzie i dla czytników ekranu.
Web/desktop i mobile liczą miejsce i gałąź tą samą
funkcją (`threadRowPlace`, `packages/domain/src/git-heads.ts`):

- **Gałąź** to bieżąca gałąź checkoutu ([worktrees.md](worktrees.md#bieżąca-gałąź)): `ThreadWorktree`
  albo `Thread.checkout_head`. Zmiana dociera jako zwykły przyrost `thread` w strumieniu overview, bez
  odpytywania i bez snapshotu. Odłączony HEAD pokazuje skrócony commit (tytuł i etykieta: „Detached at ‹commit›”).
- **Lista zadań.** Niedokończoną listę zadań wątku ([`update_tasks`](agent-bus.md#lista-zadań-update_tasks))
  oznaczają pierścień postępu i „2/5”. W webie i Desktopie w trzywierszowych kartach z gałęzią
  postęp stoi na końcu linii tytułu, przed ewentualnym oznaczeniem szkicu. W pozostałych
  kartach jest pierwszym znacznikiem w metadanych. Tooltip, etykieta dostępności i karta hover podają
  bieżące zadanie. Skończona lista nie ma znacznika, bo status wątku mówi to samo.
- **Każda wartość raz.** Worktree: miejscem jest gałąź, więc linia pokazuje tylko gałąź. Workspace:
  katalog o nazwie projektu powtarza pierwszą linię, więc znika. Inny katalog (podkatalog, inny klon)
  widać przy nazwie komputera, gdy jest na to miejsce, oraz w podglądzie wątku.
- **Bez gita** (katalog bez repozytorium, starszy worker, scratch) linia zostaje jak wcześniej: komputer
  i katalog, bez ikony i bez zastępczego tekstu.
- Długa nazwa gałęzi traci **środek**. Web zostawia do ośmiu końcowych znaków.
  Gdy w domyślnym wierszu na gałąź i miejsce zostaje mniej niż 8 rem, wielokropek
  trafia na koniec nazwy. Mobile używa `ellipsizeMode="middle"`. Gałęzie mają zwykle prefiks typu
  (`feat/`, `fix/`) i wyróżniający koniec, a wspólny bywa środek. W webie i Desktopie karta podglądu
  po najechaniu lub ustawieniu fokusu pokazuje całą nazwę w tylu liniach, ile potrzeba.
  Pełna nazwa jest też w `title` na webie i w etykiecie dostępności („Branch ‹nazwa›”).
- **Pull requesty** podpięte do wątku stoją przed znakiem dostawcy: ikona stanu najnowszego PR (open, draft,
  merged, closed, w kolorach z `pullRequestLook`), jego numer i `+N` dla pozostałych. Dane to
  `Thread.newest_pull_request` i `Thread.pull_request_count` z overview, bez dodatkowych zapytań. Bez znanych
  szczegółów (brak konta GitHub) zostaje sama liczba podpiętych PR. Web i mobile liczą znacznik tą samą funkcją
  (`threadPullRequestBadge`, `packages/domain/src/github-pr.ts`); pełny opis („Merged pull request #12, 2 more
  linked”) jest w `title` na web i w etykiecie dostępności wiersza na mobile.
  Web/desktop dodaje na ikonie małą kropkę znanego statusu checków najnowszego PR, wspólną z kartami PR:
  zieloną dla sukcesu, czerwoną dla błędu, bursztynową dla kolejki lub wymaganej akcji i pulsującą w kolorze
  pracy podczas trwania checków. Opis checków uzupełnia `title` i etykietę dostępności. Brak danych albo stan
  neutralny nie pokazuje kropki; odświeżanie korzysta wyłącznie z overview, bez dodatkowego odpytywania.
- Karta hover wątku na web/desktop pokazuje pod metadanymi listę podpiętych PR:
  ikonę stanu, numer, tytuł i znany status checków. Wiersz otwiera szczegóły PR
  w danym wątku. Lista ma własne przewijanie, pokazuje do 20 pozycji i dopisek
  `+X more` dla pozostałych, bez paginacji ani rozwijania. Odczyt
  montuje się dopiero po otwarciu karty i współdzieli cache z panelem szczegółów.
  Nieaktualne dane pozostają widoczne podczas odświeżania; brak odpowiedzi daje Retry.
- Po zapisaniu uprawnień w istniejącym wątku Codexa karta hover pokazuje tryb wątku.
  Do tego czasu oraz u pozostałych dostawców uprawnienia pochodzą z ostatniej własnej tury użytkownika
  (`last_user_turn_choices`), z domyślnym trybem wątku jako wartością zastępczą,
  tak samo jak zapisany wybór kompozytora. Etykieta, ikona i kolor używają tego
  samego trybu. Odczyt korzysta z metadanych overview, bez pobierania historii.
- Status w pierwszej linii i znak dostawcy mają zarezerwowane miejsce. W wierszu z nazwą projektu
  w webie i Desktopie znak dostawcy jest po prawej w ostatniej linii, gdzie po najechaniu pojawia się skrót archiwizacji.

Web/desktop pod nagłówkiem projektu pomija jego nazwę i logo w kartach. Zostają dwie
linie: tytuł ze statusem oraz metadane ze znakiem dostawcy. Ikona projektu pozostaje
w nagłówku. Pogrubiona nazwa projektu i lekko wcięty nagłówek worktree rozróżniają
poziomy grupowania. Tytuły wątków są wyrównane do nazwy worktree, a bez podziału
na worktree do nazwy projektu. Pod ikoną grupy biegnie jedna pionowa linia.
Oznaczenie oczekiwania lub pracy w tle z licznikiem zadań zastępuje fragment linii
bez przesuwania tytułu i metadanych. Zwykły wątek nie ma ikony chmurki.
Pracę sygnalizuje status po prawej bez spinnera przy linii.
Przy podziale worktree karta pomija też katalog i gałąź, które określa nagłówek.
Dla jedynego lokalnego workera tytuł, status i dostawca mieszczą się w jednej linii
(34 / 28 px bez oznaczeń). Postęp zadań, cel, pull requesty, szkic, harmonogram i licznik
wątków bocznych pojawiają się pod tytułem tylko wtedy, gdy dotyczą wątku. W grupach
z widoczną gałęzią lub komputerem oznaczenia stoją tuż za nazwą. Jeśli brakuje
miejsca, zaczynają kolejną linię pod ikoną gałęzi lub komputera. Menu po najechaniu nie zasłania oznaczeń.
Pinned, Needs attention i Working zachowują nazwę projektu, bo ich nagłówki go nie
identyfikują. Gdy jedynym niezrewokowanym workerem jest lokalny worker wbudowany
w desktop i nie ma połączonych komputerów, wiersz pomija nazwę i ikonę komputera.
Inne konfiguracje, także pojedynczy worker serwera, nadal pokazują tę informację.

W webie i na desktopie Settings → Threads → Thread list zawiera sekcje **Sidebar** i **Confirmations**.
Pierwsza ustawia grupowanie, kolejność projektów, widoczność sekcji Today, Working i Not started by you
oraz pozycję Working na danym urządzeniu.
Druga określa dla całego konta, czy odpięcie, archiwizacja i usunięcie wątku wymagają potwierdzenia.
Domyślnie Canopy pyta przed usunięciem.

Dostępne wartości pola „Group by” to „None”, „Project”
lub „Project & worktree”. „None” wyłącza grupowanie, „Project” zostawia tylko nagłówki
projektów, a „Project & worktree” dodaje podgrupy katalogów. Wybór zapisuje oba
istniejące ustawienia lokalne jednocześnie; wcześniejsze preferencje są odczytywane
bez migracji. Reset przywraca „None”. „Project order” jest nieaktywne przy „None”.
Podgrupy obejmują katalogi w obrębie projektu:
worktree identyfikuje jego ścieżka na konkretnym workerze i komputerze, checkout —
katalog workspace'u (fallback do cwd przy braku danych). Podkatalogi tego samego
checkoutu pozostają razem. Etykieta pokazuje bieżącą gałąź lub odłączony commit, a bez HEAD —
nazwę katalogu. Pełna ścieżka pozostaje w podpowiedzi nagłówka. Zmiana gałęzi nie
zmienia tożsamości ani zapamiętanego zwinięcia grupy. Różne katalogi z taką samą
gałęzią i identyczne ścieżki na różnych komputerach pozostają osobnymi grupami.

Nagłówki projektów i worktree są przyciskami z liczbą wątków i `aria-expanded`.
Każdą grupę można zwinąć; lokalny zapis przechowuje oba poziomy niezależnie.
Wyszukiwanie tymczasowo rozwija grupy wyników bez zmiany zapisanego stanu.
Podział worktree zachowuje wybraną kolejność wątków wewnątrz katalogu, a grupy
katalogów pojawiają się według pierwszego wątku. Ręczne przesuwanie nie przekracza
nagłówków worktree, zgodnie z dotychczasowymi granicami sekcji.

Mobile korzysta z tych samych grup i zapisu stanów rozwinięcia. „Group by” w Settings
ma te same trzy wartości; aktualizacja zachowuje dotychczasowy wybór projektu.
Natywne nagłówki i karty mają minimum 48 dp dla dotyku. W lokalnym wariancie worktree
wiersz mieści tytuł, status oraz oznaczenia po prawej bez dodatkowej pustej linii.
Szczegóły: [mobile.md](mobile.md).

## Praca w widokach Threads i Bots

Status (2026-12-06, kod źródłowy, web i desktop). Szyna nawigacji zastąpiła przełącznik.
Ikona widoku Threads i Bots ma w rogu kropkę: bursztynową, gdy coś wymaga użytkownika
(w Threads wątki czekające na decyzję, poza uśpionymi; w Bots oczekująca zgoda),
fioletową dla nieprzeczytanych wiadomości botów i pulsującą błękitną, gdy coś pracuje.
Bots pokazuje najpierw nieprzeczytane, potem zgodę, potem pracę; Threads najpierw
oczekujące wątki, potem pracę. Liczby są w dostępnej nazwie („Threads, 2 threads working”).
Wyłączony moduł zostawia ikonę w szynie, przygaszoną, z odnośnikiem do Settings → General.
Liczenie pracy jest takie samo jak niżej. Web i desktop nie mają przełącznika, spinnera
ani liczby przy etykiecie; poniższy opis dotyczy aplikacji mobilnej.

W aplikacji mobilnej przełącznik **Threads | Bots** nad listą pokazuje przy etykiecie spinner
i liczbę elementów, które w tej chwili pracują. Oznaczenie jest widoczne na obu zakładkach,
także na otwartej, i znika, gdy nic nie pracuje. Threads liczy drzewa wątków, w których
trwa lub startuje tura wątku głównego albo bocznego (także subagenta); drzewo liczy się raz,
tak jak ma jeden wiersz na liście. Nie liczą się: oczekiwanie na użytkownika lub agenta
nadrzędnego, same zadania w tle, nieprzeczytane wyniki oraz wątki uśpione, zarchiwizowane
i usunięte. Filtry listy nie zmieniają liczby. Bots liczy niezarchiwizowane boty z trwającym
wykonaniem (`Bot.executing`); oczekująca zgoda wstrzymuje je tak samo jak w wierszu bota.

Spinner i liczba stoją przed etykietą, w kolorze pracy z wierszy wątków. Za etykietą
nieaktywnej zakładki pojawia się liczba nieprzeczytanych wiadomości botów lub bursztynowa
kropka „wymaga Ciebie”. Niezobaczone wyniki są oznaczone przy wątkach na liście. Żadne
oznaczenie nie przesuwa etykiety. W sidebarze węższym niż 272 dp zostaje sam spinner.
Liczba pozostaje w tekście dla czytnika ekranu („Threads, 2 working”).
Oznaczenie pojawia się i znika animacją pop, z samą zmianą krycia przy ograniczonym ruchu.

## Usypianie

Uśpienie aktywnego wątku głównego lub bocznego użytkownika przenosi go
do zwijanej sekcji **Snoozed**. W menu web i desktop kliknięcie **Snooze for 1 hour**
usypia wątek na godzinę. Najechanie na pozycję, kliknięcie jej strzałki
lub naciśnięcie klawisza → otwiera podmenu. Podświetlenie obejmuje cały wiersz
pod kursorem i pozostaje widoczne, gdy podmenu jest otwarte. Obrys fokusu wskazuje
przycisk obsługiwany klawiaturą. Można wybrać godzinę, 2 lub 6 godzin, koniec dnia
w strefie urządzenia, konkretną datę i czas albo **Until I wake it**. Termin można
zmienić, a **Wake thread** przywraca wątek od razu. Wątek z terminem sam wraca na
listę po jego upływie, również po restarcie gatewaya.

Nagłówki **Snoozed** i **Working** mają strzałkę rozwijania po lewej
i licznik w nawiasie po nazwie. Za licznikiem biegnie cienka linia, a nagłówek
Working ma kolor nawiązujący do wskaźnika pracy. Uśpione wątki mają przygaszone
tytuły i znaki projektów oraz status „Snoozed”. Otwarty wątek oraz wiersz pod kursorem,
z fokusem lub otwartym menu mają zwykłe wyróżnienie tytułu i znaku projektu.
Na ekranie dotykowym przyciśnięcie wiersza również przywraca zwykły kontrast.
Każda sekcja rozwija i zwija listę jako całość. Domyślnie obie są zwinięte.
Klient zapamiętuje ich stan oddzielnie dla danego urządzenia i gatewaya.
Przy ograniczonym ruchu przełączenie jest natychmiastowe.
Wyszukiwanie domyślnie rozwija **Snoozed**. Wyczyszczenie zapytania przywraca
poprzednie ustawienie tej sekcji.

Uśpiony wątek pozostaje dostępny z sekcji, wyszukiwania i bezpośredniego linku.
Można go czytać, wysyłać wiadomości, odpowiadać na pytania i zatwierdzać prośby.
Bieżące tury, zadania i harmonogramy działają dalej. Uśpione drzewo jest poza
sekcjami Pinned, Needs attention i Working. Uśpienie rodzica obejmuje jego wątki
boczne. Wątek boczny uśpiony osobno zostaje w **Snoozed** do własnego wybudzenia.
Alerty są wyciszone przez cały okres uśpienia. Po wybudzeniu pozostają stan odczytu
i oczekujące interakcje. [Powiadomienia](notifications.md#kiedy-powiadamiamy)

## Priorytety na dziś

Na telefonie przytrzymaj wątek albo użyj menu w nagłówku rozmowy.
**Add to today** dodaje wątek do lokalnej listy. **Manage priority** i
**Tools → Open today’s plan** otwierają plan dla wszystkich projektów.
Zasady kolejności, dat i dziennego celu są wspólne dla wszystkich klientów.
Telefon zapisuje identyfikatory i stan planu w prywatnym pliku dla danego
parowania. Usunięcie parowania usuwa ten plik.

Status (2026-12-25, kod źródłowy). W webie i Desktopie sekcja **Today** nad listą
wątków łączy osobiste priorytety ze wszystkich projektów. Filtry projektu i workera
nie zawężają planu. Wpisanie frazy w wyszukiwarce wątków czasowo chowa sekcję.

Przełącznik **Today priorities** jest domyślnie wyłączony. Włącz go w **Settings → Threads → Thread list → Sidebar**,
aby zobaczyć sekcję i akcje w menu wątku. Po ponownym włączeniu widać
zapisany plan na bieżący dzień i cel dzienny.

W menu pojedynczego aktywnego wątku wybierz **Add to today**. Menu jest dostępne
również w nagłówku wątku na szerokim ekranie. Po przytrzymaniu wiersza na ekranie
dotykowym podnieś palec i stuknij wybraną akcję. **Manage today’s priority**
i menu przy pozycji w planie pozwalają zmienić kolejność, oznaczyć sprawę jako
ukończoną lub cofnąć oznaczenie, usunąć ją z planu albo przenieść na jutro.
**Move to tomorrow** otwiera sprawę ponownie i umieszcza ją na końcu listy
**Tomorrow**. Można ją przywrócić przez **Move to today**.

**Daily target** określa sugerowaną liczbę otwartych spraw (domyślnie 3, zakres 1–99).
Po przekroczeniu celu nagłówek podaje liczbę spraw ponad limit. Nadal można dodawać
wątki. Plan nie steruje agentem, listą jego zadań, przypięciami, uśpieniem,
harmonogramami ani stanem przeczytania. Kliknięcie tytułu otwiera wątek na zwykłych zasadach.

Po zmianie lokalnej daty pierwszeństwo mają sprawy odłożone na ten dzień.
Niedokończone trafiają za nimi, a ukończone z poprzednich dni znikają.
Wątki archiwalne i niedostępne pozostają w planie poza limitem. Można je usunąć
z planu bez otwierania. Potwierdzone usunięcie wątku usuwa jego wpis.
Plan pozostaje w profilu przeglądarki lub Desktopu dla danego gatewaya.
[Zapis i dostępność wątków](ui-api.md#lokalny-plan-dnia)

## Wyszukiwanie wiadomości w projekcie

Na iOS i Androidzie użyj **Tools → Search project messages** albo w otwartym
wątku wybierz **Search thread → Project**. Starszy gateway bez
`SearchProjectMessages` zachowuje wyszukiwanie w pojedynczej rozmowie.
Poniższy opis skrótów na pasku bocznym dotyczy webu i Desktopu.

Wpisz np. „90 sekund” w **Search threads** i wybierz **Search project messages**.
Lista w panelu bocznym nadal filtruje tytuły i nazwy projektów. Dopiero otwarcie
okna wyszukiwania wiadomości wysyła zapytanie o treść. W otwartym wątku można
też wybrać **Thread actions → Search thread → Project**. **This thread** zachowuje
dotychczasowe wyszukiwanie w bieżącym wątku.

Wybierz jeden projekt na bieżącym gatewayu. Wyszukiwanie obejmuje wątki główne
i boczne. **Include archived threads** dołącza archiwum na czas wyszukiwania.
**Include research threads** zmienia też filtr paska bocznego na tym urządzeniu.
Aby znaleźć wiadomości z archiwalnych wątków badania, zaznacz obie opcje.
**Load more** pobiera kolejną stronę. Każda pasująca wypowiedź pojawia się raz, z tytułem wątku,
autorem (**You** albo **Agent**), datą i fragmentem wokół pierwszego trafienia.
Fraza jest dosłowna, bez rozróżniania wielkości liter. Polskie znaki zachowują
znaczenie, więc „ŁÓDŹ” pasuje do „Łódź”, a „Lodz” nie pasuje.

Wybranie wyniku otwiera wątek, doładowuje potrzebne strony historii, rozwija
odpowiedni fragment i wyróżnia wiadomość. Wspólny początek forków prowadzi
do źródła, jeśli jest widoczne w tym zakresie, a w przeciwnym razie do jednego
z widocznych forków. Po zmianie historii wynik może być już niedostępny.
[Zakres treści i stronicowanie](ui-api.md#wyszukiwanie-wiadomości-projektu)

## Filtr, menu i archiwum

Szare tło zaznaczenia w sidebarze wskazuje wyłącznie otwarty wątek, także podczas pracy i najechania.
Zaznaczenie kilku wątków do wspólnej akcji ma osobny odcień marki (niżej, przy menu).
Pracę oznaczają pierścień i etykieta „Working” z czasem; sam stan pracy nie dodaje tła ani
nie przygasza tekstu. Hover niezaznaczonego wiersza jest słabszy od zaznaczenia, a fokus
klawiatury ma osobny obrys. Te same reguły obowiązują dla wątków głównych i bocznych.

W web i desktop „Completed” oznacza nieprzeczytany wynik. Klient zgłasza odczyt,
gdy koniec rozmowy jest wczytany i widoczny, również jeśli zaraz potem przejdziesz do
innego wątku. Po potwierdzeniu odczytu wiersz od razu pokazuje czas ostatniej aktywności.

Opcjonalna sekcja „Working” w web/desktop i mobile grupuje nieprzypięte drzewa z pracującą
lub startującą turą, pytaniem do rodzica-agenta albo samymi zadaniami w tle. Licznik obejmuje
wiersze drzew w tej sekcji. Nowy wątek wysłany z pierwszą wiadomością pozostaje w Working
także między gotowością sesji a startem pierwszej tury, również przy zwiniętej sekcji.
Nieprzeczytany wynik wcześniejszej tury nie wyłącza wątku, który
już pracuje ponownie. Wyniki subagentów pozostają wewnątrz wątku i nie zmieniają sekcji rodzica.
Pytanie skierowane do użytkownika w dowolnym aktywnym dziecku nadal wyłącza całe drzewo
z „Working”, podobnie jak nieprzeczytany wynik niepracującego wątku głównego lub bocznego
utworzonego przez użytkownika. Samo zadanie w tle nie przesłania takiego wyniku.

Po włączeniu „Working section” ustawienie „Working section position” wybiera położenie
całej sekcji względem pozostałych aktywnych wątków, w tym Pinned i Needs attention.
„Top” umieszcza ją na początku, a „Bottom” pod zwykłą listą, przed Not started by you,
Snoozed i archiwum. Wybór zachowuje kolejność wątków w sekcjach i jest pamiętany po wyłączeniu
„Working section”.

Nieotwarty wątek ze szkicem (lokalnym lub z innego urządzenia) ma delikatne fioletowe
tło i obrys, także podczas najechania. Zapis, wysłanie lub usunięcie szkicu aktualizuje
wyróżnienie bez odświeżania. Otwarty wątek zachowuje zwykłe zaznaczenie; bursztynowe
wyróżnienie oczekującej interakcji ma pierwszeństwo. Wątki niedostępnego komputera
zachowują przygaszony wygląd. Znacznik `Draft` w głównym wierszu pojawia się na prawym końcu linii tytułu.

**Filter threads** obok **Search threads** pozwala wybrać projekt, a w webie i Desktopie
także kilka projektów i workerów. Filtry są lokalne dla urządzenia i gatewaya.
Przypięcia synchronizują się między urządzeniami. Wyszukiwanie tytułów wątków
głównych i bocznych oraz nazw projektów uwzględnia wybrane filtry.

Wątki planowania i wykonania badań Autoresearch są domyślnie ukryte, także wśród
przypiętych, uśpionych i archiwalnych wątków oraz w palecie poleceń.
Zaznacz **Include research threads**, aby uwzględnić je bez zmiany wyboru projektów
ani workerów. Gdy wątek wymaga odpowiedzi lub zgody użytkownika, pojawia się
na liście na czas oczekiwania. Bezpośredni link do wątku działa niezależnie od
filtra. W otwartym wątku można nadal wyszukiwać wiadomości przez **This thread**.

W web/desktop ikona „New thread” przy nagłówku projektu otwiera kompozytor
z wybranym projektem i jego zwykłymi ustawieniami początkowymi. Kiedy ikona się pojawia,
przejmuje pozycję strzałki przy prawej krawędzi, wyrównaną z ikoną dostawcy w wierszu wątku.
Strzałka i licznik odsuwają się razem w lewo, a nazwa zachowuje swoje miejsce. Przy ograniczeniu
ruchu zmiana pozycji jest natychmiastowa. Ikona przy nagłówku
worktree wybiera także komputer i dokładny katalog grupy: bieżący checkout albo
istniejący worktree. Wysłanie pierwszej wiadomości tworzy wątek. Jeśli wskazany
worktree przestanie być dostępny, kompozytor wymaga innego wyboru przed wysłaniem.

Bez skrótu do konkretnego projektu kompozytor sprawdza kolejno ustawienie
**Project and worker**, projekt ostatnio wybrany w pickerze i projekt ostatnio
rozpoczętego wątku. Gdy żaden nie jest dostępny, używa zwykłego wyboru zastępczego
z listy projektów. Początkowo brakujący domyślny workspace lub ostatnio wybrany
projekt może pojawić się z opóźnieniem, dopóki użytkownik nie zmieni wyboru ani
nie zacznie pisać. W wybranym projekcie kompozytor preferuje jego ustawienia,
następnie ustawienia użytkownika albo ostatnio używany workspace. Samo otwarcie
skrótu do projektu nie zapisuje tej preferencji. Gdy wybrany projekt lub workspace
zniknie w czasie pisania, formularz czeka na jego powrót lub zmianę wyboru.
Utrata połączenia z gatewayem lub workerem blokuje wysłanie do czasu powrotu
połączenia. Formularz zachowuje wybrany projekt i worker.

Pod aktywnymi wątkami znajduje się zwijana sekcja „Archived · N” z chevronem. Licznik obejmuje
główne wiersze pasujące do filtrów i wyszukiwania. Urządzenie zapamiętuje stan rozwinięcia.
Zwinięta sekcja pobiera sam licznik, a
pierwszą stronę (20 wierszy) pobiera z wyprzedzeniem: gdy pasek jest bezczynny (ponownie po zmianie
licznika) oraz po najechaniu lub fokusie na nagłówku. Ta strona zostaje w pamięci podręcznej; zmiana
wątku lub projektu ze strumienia i ponowne połączenie oznaczają ją jako nieaktualną. Rozwinięcie
pokazuje ją od razu (nieaktualną odświeża w tle), a bez niej po 200 ms pokazuje szkielet kilku
wierszy o docelowej wysokości. Wysokość listy płynnie podąża za treścią (szkielet, wiersze, kolejne
strony), nowe wiersze wchodzą z lekkim opóźnieniem kolejnych; przy `prefers-reduced-motion` bez
ruchu. „Load more” pobiera kolejne strony; zwinięcie zostawia w pamięci tylko pierwszą. Wiersz ma przygaszony awatar projektu, ucięty tytuł, względny czas
archiwizacji po prawej i to samo menu z „Unarchive”. Zwinięcie pozostawia sam nagłówek; jeśli otwarty
wątek jest archiwalny, sekcja pokazuje jego wyróżniony wiersz i przypina całość u dołu podczas
przewijania. Wyjątkiem są boczne pod aktywnym rodzicem: pozostają w jego „Previous agents”.
Archiwizacja otwartego wątku ani wejście w archiwalny wątek nie rozwijają sekcji: wystarcza ten wiersz.
Indeks startowy nie przesyła całego archiwum. Szczegóły stron: [ui-api.md](ui-api.md#pasek-boczny-i-cykl-życia-wątku).

Menu otwiera prawy przycisk myszy, przytrzymanie na ekranie dotykowym, klawisz Menu lub Shift+F10
na wierszu i przycisk „…” po najechaniu lub ustawieniu fokusu. Dotknięcie przechodzi do wątku.
Strzałki obsługują menu, Escape zamyka je i oddaje fokus. Telefon używa dolnego arkusza.
Akcje: nowa karta, nowy wątek w projekcie, przypięcie, rename, generowanie tytułu, stan przeczytania,
filtr projektu, kopiowanie, ustawienia, archiwizacja i usunięcie. Odpowiednie akcje bieżącego wątku są w Cmd+K.

Status (2026-11-27): w web i desktop sidebar pozwala zaznaczyć kilka wątków. Cmd+klik na macOS
(Ctrl+klik w Windows i Linux) przełącza wiersz, Shift+klik zaznacza zakres w kolejności widocznej
w sidebarze, Cmd/Ctrl+Shift+klik dodaje zakres. To samo działa z Enter na wierszu z fokusem.
Pierwsze takie kliknięcie traktuje otwarty wątek jako zaznaczony, więc klik w pierwszy wątek
i Shift+klik w ostatni zaznacza wszystkie pomiędzy. Zaznaczenie obejmuje wątki główne, boczne,
uśpione i archiwalne. Zaznaczony wiersz ma odcień i obrys marki (pierwszeństwo przed bursztynowym
i fioletowym wyróżnieniem), a czytnik ekranu słyszy „Selected”. Zwykły klik w wiersz lub Escape
czyści zaznaczenie. Na ekranach dotykowych zaznaczania nie ma.

Menu otwarte na zaznaczonym wierszu (prawy przycisk, „…”, klawisz Menu) działa na całą grupę
i pokazuje jej liczność. Akcje: przypięcie lub odpięcie, stan przeczytania, uśpienie z presetami lub do wybranej daty i godziny (jeden dialog dla całej grupy),
wybudzenie uśpionych, archiwizacja aktywnych, przywrócenie archiwalnych i usunięcie. Etykiety
podają, ilu wątków dotyczą. Wątki niedostępnego komputera są pomijane. Archiwizacja i usunięcie
respektują potwierdzenia z ustawień; wątek boczny zaznaczony razem z rodzicem idzie z nim.
Po archiwizacji „Undo” przywraca całą grupę. Po usunięciu komunikat podaje liczbę usuniętych wątków. Menu
otwarte na niezaznaczonym wierszu czyści zaznaczenie i pokazuje zwykłe akcje tego wątku.

Na web/desktop najechanie na wiersz lub fokus wewnątrz niego odsłania menu „…”
w miejscu statusu lub czasu. W krótkich wierszach skrót „Archive” lub „Unarchive”
zajmuje miejsce po lewej stronie menu. W pełnym wierszu „Archive” zajmuje miejsce
znaku dostawcy pod menu. Oba przyciski mają osobne pola kliknięcia, a tytuł i podpis
pozostają na swoich pozycjach. Otwarte menu utrzymuje przyciski widoczne, a Escape
oddaje fokus przyciskowi menu, gdy to on je otworzył. Przy ograniczeniu ruchu zamiana jest natychmiastowa.
Skrót respektuje te same potwierdzenia i ograniczenia dostępności co menu, a po powodzeniu oddaje
fokus następnemu wierszowi (ostatni — poprzedniemu; pusta lista — wyszukiwaniu).
Na ekranach bez hovera i z grubym wskaźnikiem skrót jest ukryty; menu pozostaje dostępne.
W grupowaniu „Project & worktree” skrót „Archive” jest ukryty, aby nie nachodził na menu „…”.
W tych widokach otwarty wątek można zarchiwizować też bezpośrednio z nagłówka,
bez rozwijania menu, również gdy sidebar jest zwinięty.
Archiwizacja z menu i skrótu oferuje toast „Thread archived” z „Undo” przez sześć sekund.
Cofnięcie przywraca wątek i jego kaskadę przez istniejące API, bez wznawiania pracy.

Archiwum zachowuje czytelną oś czasu. Zamiast kompozytora pokazuje ikonę, czas i autora archiwizacji
(użytkownik, agent albo archiwizacja razem z rodzicem), „Unarchive” i odnośnik do rodzica subagenta.
Przywrócenie płynnie przywraca kompozytor. Starsze archiwum pokazuje tylko znane informacje.
Gateway odrzuca wiadomości do archiwum.

### Not started by you

Przełącznik **Settings → Threads → Thread list → Sidebar → Not started by you**
jest domyślnie wyłączony w webie, Desktopie, na iOS i Androidzie. Po włączeniu wątki utworzone przez boty, agentów, harmonogramy
i automatyzacje trafiają do jednej sekcji pod zwykłą listą i Working. Licznik obejmuje
pasujące drzewa po zastosowaniu filtrów. Pusta sekcja znika. Początkowo jest zwinięta,
a urządzenie zapamiętuje jej stan. Wyszukiwanie rozwija wyniki bez zmiany tego wyboru.

W sekcji każdy bot i każdy wątek zlecający pracę ma własną zwijaną grupę z licznikiem.
Nagłówki **Bot · nazwa** i **Thread · tytuł** wskazują bezpośrednie źródło.
Jeżeli A uruchomił B, a B uruchomił C, wątek B widać pod A, a C pod B.
Identyfikator źródła zachowuje stan zwinięcia po zmianie nazwy i rozdziela jednakowe
nazwy. Gdy brakuje nazwy, nagłówek pokazuje **Unknown bot** lub **Unknown thread**.
Pozostałe wątki trafiają do **Scheduled threads** albo **Other automatic threads**.
Kolejność grup wynika z pozycji ich pierwszego widocznego wątku. Wewnątrz grupy
obowiązuje wybrane sortowanie.

Domyślnie decyduje pochodzenie wątku głównego. Odpowiedź użytkownika w wątku bota ani wiadomość
bota w wątku użytkownika nie zmieniają przypisania. Przypięte wątki pozostają w Pinned.
Jeśli wątek lub jego aktywny wątek boczny czeka na decyzję użytkownika, całe drzewo
wraca na zwykłą listę, a przy grupowaniu projektów do Needs attention. Po odpowiedzi
wraca do Not started by you. Today, Snoozed i archiwum zachowują własne reguły.

### Odłączanie wątku

W menu samodzielnego wątku uruchomionego przez inny wątek wybierz **Detach from thread**.
Wątek pojawi się obok Twoich rozmów na wszystkich urządzeniach, także gdy pasek
grupuje tylko **Started by threads**. Podlega tym samym filtrom, sortowaniu oraz
regułom Pinned, Working i Snoozed. Historia, projekt, praca agenta i informacja
o źródle pozostają bez zmian. Archiwizacja źródła pomija całą odłączoną gałąź.

**Reattach to thread** przywraca powiązanie z pierwotnym wątkiem. Kolejna archiwizacja
źródła na tym samym gatewayu znów obejmie tę gałąź. Na osobnych połączonych
komputerach zmienia się tylko grupowanie. Wątki boczne pozostają przy rodzicu.

W sekcji **Not started by you** wątki bez wątku źródłowego, np. utworzone przez
bota lub harmonogram, mają polecenia **Move to Threads** i **Restore grouping**.
Zmiana dotyczy tylko miejsca na liście. Po każdej z tych operacji można wybrać **Undo**.

### Wątki uruchomione przez inne wątki

W webie i Desktopie samodzielne wątki utworzone przez
[`start_thread`](agent-bus.md#uruchamianie-samodzielnych-wątków) trafiają domyślnie
do zwijanej sekcji **Started by threads**. Każdy wątek źródłowy ma własną grupę.
Filtry projektów i workerów dotyczą wyników. Nagłówek zachowuje tytuł źródła,
także gdy źródło nie pasuje do filtrów.
Przypięcia i prośby o decyzję mają pierwszeństwo. Poza grupą pozostają też wątki
z nieobejrzanym błędem lub przerwaniem tury własnej albo wątku bocznego użytkownika.

Po włączeniu **Not started by you** tę samą sekcję zajmuje szersza grupa z opisanymi
wyżej regułami. Oba warianty współdzielą stan rozwinięcia. Wyszukiwanie rozwija
grupę na czas wyszukiwania. [Podsumowanie wątku](workspace.md#podsumowanie-wątku)
pozwala przejść między wątkami niezależnie od filtrów listy. Każdy zachowuje
własne drzewo wątków bocznych i można go [zarchiwizować osobno](#archiwizacja-i-przywracanie-powiązanych-wątków).

### Kontynuacja po usunięciu worktree

Wątek z `Thread.worktree.removed_at` zachowuje rozmowę, ale jest tylko do odczytu.
Web/desktop i mobile zastępują kompozytor kartą „This thread is read-only” i akcją
„Continue work”, również gdy wątek jest zarchiwizowany. Akcje wymagające starego katalogu
(wiadomości, fork, rewind, cel, harmonogram, zmiana gałęzi i edycja plików) są niedostępne.

„Continue in a new worktree” tworzy osobny wątek główny i nowe worktree na tym samym workerze,
w tym samym projekcie i workspace. Picker bazy proponuje poprzednią gałąź, jeśli istnieje,
następnie poprzednią bazę, gałąź domyślną, bieżącą lub pierwszy dostępny ref.
Użytkownik może wybrać inną dostępną gałąź.
Źródło zachowuje id, cwd, worktree i archiwizację; przywrócenie go nie jest wymagane.

Nowa sesja dziedziczy instancję, model, wysiłek i instrukcje. Po **Full access** kontynuacja
korzysta z **Sandbox** (`FULL_AUTO`) u dostawców obsługujących ten tryb, a z **Ask** w Antigravity
i na konfigurowalnych agentach ACP. Zapisany przed uruchomieniem sesji handoff
przekazuje ograniczony fragment widocznej rozmowy (także odziedziczonej), id źródła i informację
o zmianie katalogu. Jest to skrót kontekstu, nie natywny fork ani pełna historia dostawcy;
działa także dla Groka i bez plików starej sesji. Kliknięcie nie uruchamia inferencji.
Nowy checkout zawiera pliki wybranej bazy; niezapisane pliki usuniętego worktree nie wracają.
Ponowienia tego samego żądania nie tworzą kolejnych wątków ani worktree.
Gateway nie trzyma transakcji bazy podczas zapytania Git na workerze. Krótka transakcja sprawdza
źródło i wcześniejszy wynik żądania, potem worker tworzy worktree, które gateway od razu rejestruje.
Druga krótka transakcja ponownie sprawdza źródło, wynik żądania i nowe worktree, a następnie zapisuje
wątek razem z poleceniem dla workera. Id worktree wynika z id żądania: ponowienie po próbie przerwanej
po rejestracji używa tego samego, nieużywanego worktree, a równoczesne ponowienia w gatewayu czekają
na trwającą próbę.

### Automatyczna archiwizacja po merge

W web/desktop Settings → Threads → Archiving → **Auto-archive after merge** ustawia domyślne
zachowanie konta; początkowo jest wyłączone. Projects → wybrany projekt
udostępnia **Use my default (on/off)**, **On** i **Off**. W web/desktop sekcja
Pull requests w podsumowaniu wątku ma kompaktowy przełącznik i ikonę informacji.
Podpowiedź wskazuje, czy wartość pochodzi z konta, projektu czy samego wątku.
Natywny mobile ma ten sam przełącznik pod PR-ami w Thread details, ze źródłem
ustawienia w opisie; zapis jest nieaktywny offline, przy nieświeżym panelu i w archiwum.
Zmiany obejmują istniejące i nowe wątki; jawne nadpisanie ma pierwszeństwo przed
późniejszą zmianą ustawienia nadrzędnego. Wątek dziedziczy ustawienie do pierwszej
ręcznej zmiany przełącznika; podsumowanie nie udostępnia przycisku resetu.

Gateway archiwizuje dopiero po potwierdzeniu merge **wszystkich** podpiętych PR-ów.
Samo zamknięcie PR bez merge ani brak PR-ów nie wystarczają. Archiwizacja czeka,
aż wszystkie objęte nią wątki skończą pracę, także te uruchomione przez `start_thread`.
Gateway sprawdza to również bez otwartego klienta.
Podsumowanie archiwum pokazuje **Auto-archived after pull requests merged**;
wątki boczne zachowują zwykłe oznaczenie archiwizacji razem z rodzicem.
Ręczne **Unarchive** wyłącza automat dla wszystkich przywróconych wątków,
aby nie trafiły od razu ponownie do archiwum.
Można go ponownie włączyć w podsumowaniu. Nie usuwa to plików workspace'u.
Szczegóły odczytu stanu PR i warunków ponowienia:
[github.md](github.md).

### Automatyczna archiwizacja po okresie bezczynności

W **Settings → Threads → Archiving → Inactivity** można włączyć
**Auto-archive inactive threads** i zapisać od 1 do 36500 pełnych dni (po 24 godziny).
Funkcja jest domyślnie wyłączona. Obejmuje istniejące i nowe wątki po co najmniej
pełnym okresie od włączenia lub zmiany liczby dni. Wyjęcie wątku z archiwum rozpoczyna dla niego nowy okres.

Gateway liczy czas od ostatniej aktywności w całej otwartej rodzinie, łącznie
z nadal połączonymi wątkami uruchomionymi przez `start_thread` i ich wątkami bocznymi.
Uwzględnia utworzenie wątku, dodanie tury do kolejki, jej rozpoczęcie lub zakończenie
oraz zapis zdarzenia rozmowy. Jako początek rodziny kwalifikuje lokalne wątki główne
użytkownika. Pomija w tej roli wątki utworzone przez boty, agentów i harmonogramy.
Przypięcie, uśpienie, nieprzeczytany wynik, oznaczenie jako
nieprzeczytany lub szkic zapisany na komputerze wątku chronią całą rodzinę.
Szkic zapisany na innym połączonym komputerze pozostaje dostępny po archiwizacji.
Pracujące wątki, niedokończone cele, oczekujące interakcje, aktywne
obserwowanie CI, zaplanowana praca
i operacje w toku również odraczają archiwizację.
Powiązany wątek boczny na innym komputerze chroni rodzica tak długo, jak istnieje
to powiązanie.

Gateway sprawdza warunki przy starcie i co minutę, także bez otwartego klienta,
oraz ponownie po zablokowaniu ustawień i wątków. Każdy połączony komputer
stosuje ustawienie konta do własnych danych. Wyłączenie modułu Threads wstrzymuje
archiwizację. Akcja przenosi rodzinę do **Archived** standardową ścieżką i
oznacza wątek główny jako **Auto-archived for inactivity**. Jeśli właściciel
włączył usuwanie archiwum, jego termin biegnie od tej archiwizacji.

### Automatyczne usuwanie archiwum

Sekcja **Archived threads** (w web/desktop w Settings → Threads → Archiving) pozwala włączyć automatyczne usuwanie
po dowolnej liczbie pełnych dni od archiwizacji (1–36500). Domyślnie funkcja jest
wyłączona. Zmianę zatwierdza osobny przycisk **Save**; obejmuje ona również już
zarchiwizowane wątki. Ustawienie należy do konta i synchronizuje się przez istniejące
udostępnianie konfiguracji między komputerami. Każdy gateway sprząta własne dane
właściciela, także gdy żaden klient nie jest otwarty.

Wyłączenie modułu **Threads** wstrzymuje kwalifikowanie i usuwanie treści wątków, wygaszanie szkiców oraz okresową kompakcję transkryptów. Po włączeniu gateway wraca do rozpoczętych partii i uwzględnia bieżący wiek archiwum.

Termin wynika z `archived_at`, nie z ostatniej aktywności. Powtórna archiwizacja
nie przedłuża czasu; przywrócenie wyłącza wątek z retencji, a kolejna archiwizacja
rozpoczyna nowy okres. Wyłączenie ustawienia zatrzymuje kwalifikowanie kolejnych
wątków, ale nie cofa rozpoczętego trwałego usunięcia.

Usunięcie jest nieodwracalne: znika wątek, jego transkrypt i ciężkie dane historii.
Gateway zachowuje niewielkie znaczniki, relacje i ACK potrzebne do deduplikacji
oraz odrzucania spóźnionych zdarzeń workera. Nie można użyć `RestoreThread`, aby
odtworzyć te dane. Retencja zachowuje pliki projektu i katalogi scratch. Worker może
usunąć własne kopie załączników i sesje CLI przypisane wyłącznie do usuniętego wątku.
Współdzielone bloby pozostają, dopóki inne rozmowy nadal ich używają.

Usuwanie źródła historii czeka na zachowane forki, a usuwanie rodzica na jego
zachowane dzieci. Trwająca praca i nieukończone operacje również odraczają
sprzątanie. Gateway sprawdza warunki ponownie pod blokadą, więc równoczesne
przywrócenie albo wyłączenie retencji nie powoduje usunięcia na podstawie starego
odczytu. Szczegóły partii i ochrony danych: [database-retention.md](database-retention.md).

### Archiwizacja i przywracanie powiązanych wątków

Archiwizacja przerywa turę i zatrzymuje zadania w tle, sesję harnessu, lokalne
sesje automatyzacji oraz podglądy, obserwatory i otwarte uchwyty plików. Wygasza
sekrety wątku i oczekujące zgody, anuluje harmonogramy i obserwowanie CI, a aktywny
cel wstrzymuje. Polecenie sprzątania pozostaje w trwałym outboxie do potwierdzenia
workera, również po archiwizacji offline. Retencja czeka na to potwierdzenie.
Wyniki zatrzymania nadal zapisują się w archiwum; ani notatka platformy, ani
natywna pobudka harnessu nie zaczynają nowej tury.

Przywrócenie odblokowuje kolejną wiadomość i zachowuje historię rozmowy. Nie
wznawia zatrzymanych procesów, harmonogramów, podglądów ani automatyzacji; cel
pozostaje wstrzymany. Nowa wiadomość czeka na zakończenie starego sprzątania,
a sesje harnessu i narzędzi są tworzone ponownie dopiero, gdy są potrzebne. Szczegóły:
[execution.md](execution.md#pobudka-agent-dowiaduje-się-o-każdym-końcu-zadania).

Jeżeli wątek zarchiwizowano offline jeszcze przed utworzeniem sesji dostawcy,
samo przywrócenie i powrót workera również niczego nie uruchamiają. Dopiero
nowe wejście użytkownika odtwarza utworzenie sesji z zachowanym punktem forka,
instrukcjami i katalogiem; wiadomość czeka na jej gotowość.

Gdy właściciel archiwizuje wątek główny, gateway przechodzi przez kolejne poziomy
`start_thread` aż do końca każdej otwartej gałęzi. Obejmuje też aktywne wątki boczne
każdego z tych wątków. Działa to między projektami i workerami tego samego gatewaya,
niezależnie od ustawień listy. Wątki na osobnych połączonych komputerach pozostają
bez zmian. Gateway pomija gałęzie [odłączone](#odłączanie-wątku), wcześniej zarchiwizowane lub usunięte.
Samo wysłanie wiadomości, obserwowanie i fork nie tworzą takiego powiązania.

Gateway w jednej transakcji przerywa działające tury, anuluje kolejkę, harmonogramy
i oczekujące dostarczenia. **Unarchive** przywraca tylko gałęzie zamknięte tą samą
operacją, z pominięciem zarchiwizowanych projektów. Nie wznawia pracy.
Samodzielny wątek można też przywrócić osobno, razem z jego gałęzią.
Automatyczna archiwizacja po merge i po okresie bezczynności obejmuje tę samą rodzinę.
Archiwizacja projektu, akcje automatyzacji i narzędzia botów zachowują dotychczasowy
zakres. Usunięcie wątku nie usuwa samodzielnych wątków uruchomionych przez `start_thread`.

Wątki boczne zamknięte razem z rodzicem otrzymują `archived_by=cascade`.
**Unarchive with parent** przy takim wątku przywraca głównego i jego gałąź.
Boczne zarchiwizowane wcześniej przez użytkownika albo agenta pozostają w archiwum.
Samodzielna archiwizacja bocznego nie zmienia rodzica ani rodzeństwa. Najpierw trzeba przywrócić
rodzica, aby niezależnie przywrócić jego dziecko. W Archived główny ma jeden wiersz, a boczne są
pod nim w „Previous agents”; nie powielają się jako osobne wyniki ani na aktywnej liście.

Archiwizacja, wyjmowanie z archiwum i usuwanie blokują zmianę wierszy wątków przez
inne transakcje. Równoległy zapis workera może sprawdzić klucz obcy wskazujący
rodzica i zakończyć transakcję, gdy kaskada czeka na jego wątek boczny.

Subagenci są dostępni w szczegółach rodzica, bez własnych wierszy w sidebarze. Domyślna preferencja
urządzenia grupuje zakończonych pod rozwijanym „N finished”, także gdy nie ma aktywnych.
Wiersz pokazuje dostawcę, tytuł, wynik i czas; otwiera historię oraz kompozytor subagenta.
Archiwalny subagent wymaga najpierw „Unarchive”. Szczegóły preferencji: [ui-api.md](ui-api.md#pasek-boczny-i-cykl-życia-wątku).
Przypięcia używają FLIP,
archiwizacja/usunięcie zwija wiersz; menu i grupy respektują wspólne tokeny oraz ograniczenie ruchu.
Wspólny `SidebarThreadChildren` utrzymuje ten sam układ dzieci w obu listach; kompaktowy
`SidebarArchivedThread` korzysta ze wspólnego `SidebarThreadLink`, więc obsługa menu pozostaje jedna.

Ręczne **Delete** nieodwracalnie usuwa wątek wraz z jego wątkami bocznymi.
Potwierdzenie podaje liczbę dzieci. Gateway przerywa ich tury, anuluje harmonogramy
i kolejkę, a wątki od razu znikają z list, wyszukiwania, wzmianek i `list_threads`.
W web/desktop i mobile po Delete nie ma akcji „Undo”. Aby zachować historię
z możliwością powrotu do rozmowy, można wybrać **Archive**.

Gateway czyści historię partiami w tle po zamknięciu zasobów workera i dopiero wtedy,
gdy zachowane wątki boczne i forki zwolnią zależności. Dotyczy to również wątków usuniętych przed aktualizacją.
Pliki workspace pozostają na dysku. [Retencja danych](database-retention.md) · [API cyklu życia wątku](ui-api.md#pasek-boczny-i-cykl-życia-wątku)

Archiwizacja i usunięcie anulują również oczekujące dostarczenie odpowiedzi `ask_user` oraz notatek
zadań w tle. Przywrócenie nie odtwarza tych powiadomień jako nowych tur.

Status: **zaimplementowane**; schemat w `packages/db/src/migrations`, testy na PostgreSQL w `packages/db/test`.

Powiązane: [data-model.md](data-model.md), [protocol.md](protocol.md), [durability.md](durability.md).

Tytuły generowane przez SDK na workerze, ustawienia i zasady rename/regeneracji: [thread-titles.md](thread-titles.md).

## 1. Pojęcia

```mermaid
flowchart TB
    P["Projekt<br/>(właściciel, nazwa)"]
    WS1["Workspace<br/>worker A : /work/repo"]
    WS2["Workspace<br/>worker B : C:/work/repo"]
    AG["Agent (szablon)<br/>globalny lub prywatny"]
    M["Wątek główny<br/>Claude · worker A · /work/repo"]
    S1["Wątek boczny<br/>fork po turze 3"]
    S2["Wątek boczny<br/>bez historii, Codex (reviewer)"]
    S3["Wątek boczny<br/>fork z wątku bocznego"]
    T["Tury → zdarzenia (transkrypt)"]

    P --> WS1
    P --> WS2
    P --> M
    WS1 -. "miejsce uruchomienia" .-> M
    AG -. "konfiguracja startowa (snapshot)" .-> M
    M --> S1
    M --> S2
    S1 --> S3
    M --> T
```

| Pojęcie | Co to jest |
|---|---|
| **Projekt** | Logiczna jednostka pracy użytkownika (np. repozytorium). Grupuje wątki. |
| **Workspace** | Fizyczne miejsce projektu: katalog na konkretnym workerze. Ten sam projekt może mieć kopie na kilku maszynach. |
| **Agent** | Szablon: dostawca, model, instrukcje, tryb uprawnień. Globalny (dla wszystkich) albo prywatny. **Nie ma miejsca uruchomienia.** |
| **Wątek** | Jedna trwała rozmowa Canopy z własnym ID, miejscem pracy i historią. Kolejne tury mogą należeć do różnych profili i sesji dostawców. |
| **Wątek boczny** | Wątek pod wątkiem głównym (albo innym bocznym), w workspace rodzica na tym samym workerze. Domyślnie ten sam katalog/worktree; jawnie można wybrać checkout albo własny worktree. Może dziedziczyć historię rodzica (fork). |
| **Tura** | Jedno wejście (użytkownika albo agenta) i praca dostawcy do zakończenia. Jednostka kolejkowania, przerwania i forka. |
| **Zdarzenie** | Element transkryptu: `(thread_id, seq)`, tylko dopisywane. |

Zmiana względem wcześniejszego szkicu: `agents.worker_id` i `agents.cwd` znikają. Miejsce uruchomienia należy do wątku, nie do agenta. Dzięki temu globalnego agenta można użyć w wątku dowolnego projektu na dowolnym workerze. `conversations`, `messages` i `agent_sessions` zastępuje para wątki + tury.

## 2. Przypisanie wątku do workera i workspace’u

Historia dostawcy pozostaje na urządzeniu workera. Przy wznowieniu Claude i Codexa worker oddzielnie rozstrzyga tożsamość sesji i katalog roboczy nowej tury.

- worker i workspace mogą się zmienić przy przeniesieniu wątku. Wybór innego
  dostawcy albo profilu w kompozytorze zachowuje dotychczasowe miejsce pracy. [Przeniesienie wątku](thread-transfers.md)
- `provider_thread_id` wskazuje bieżącą sesję. Zdarzenie `thread_ready`, zatwierdzona
  zmiana dostawcy, rewind i Undo aktualizują powiązanie. Tura przechowuje własny
  zapis dostawcy, profilu, sesji oraz punktu wykonania,
- wątek boczny ma **ten sam** worker i workspace co rodzic; domyślnie dziedziczy katalog/worktree,
  a jawny wybór checkoutu lub własnego worktree podlega triggerom miejsca i właściciela (migracja `0067`),
- jeśli worker zostanie wycofany, jego wątki stają się tylko do odczytu. Transkrypt w PostgreSQL zostaje.

Wątek główny Claude lub Codexa można przenieść na inny worker razem z sesją dostawcy i plikami
([thread-transfers.md](thread-transfers.md)); w innych przypadkach przeniesienie pracy na inną maszynę to nowy
wątek w innym workspace tego samego projektu.

### Projekt na wielu workerach i systemach

Projekt nie jest przypięty do maszyny. Ma dowolnie wiele workspace'ów, każdy to para (worker, katalog), np. to samo repozytorium na serwerze Linux, na Macu i na Windows. Wątek wybiera jeden workspace i zostaje na nim do końca.

- **Ścieżki według systemu workera**, nie gateway (`apps/gateway/src/store/paths.ts`). Styl wynika z `os` zgłoszonego przez workera, a gdy jest nieznany — z samej ścieżki. Gateway zapisuje ścieżkę w postaci kanonicznej (separatory systemu, bez końcowego separatora, rozwiązane `..`).
- **Sprawdzenia workspace'u:** dowolna ścieżka bezwzględna, bez duplikatu w projekcie na tym workerze (bez rozróżniania wielkości liter na Windows i macOS). Dodanie i zmiana katalogu wymagają połączonego workera, który sprawdza istnienie katalogu. `cwd` wątku leży w jego workspace; wątek boczny jest w workspace rodzica. Worker ponownie sprawdza ścieżki rzeczywiste przy starcie wątku. Dostęp ograniczają uprawnienia użytkownika OS oraz tryb uprawnień i sandbox danego wątku.
- **Worker offline:** wątek i wiadomości są przyjmowane, a komendy czekają w outboxie do ponownego połączenia tego workera. Komendy nigdy nie trafiają do innego workera projektu.
- Synchronizacja kodu między kopiami projektu (git push/pull) jest poza platformą: workspace'y to niezależne katalogi.
- **Na których workerach żyje projekt:** na tych, na których ma workspace (wszystkich albo tylko niektórych, jak skonfiguruje użytkownik). Nowy wątek wybiera projekt, a potem worker spośród jego workspace'ów. `UpdateWorkspace` zmienia katalog (te same sprawdzenia co przy dodaniu); istniejące wątki zostają w swoim `cwd`. `RemoveWorkspace` zdejmuje projekt z workera (archiwizacja workspace'u): nowe wątki główne nie mogą go wybrać, istniejące działają dalej, a ich wątki boczne i forki powstają w tym samym workspace'ie.

## 3. Wątki boczne

- Tworzy je użytkownik (`origin = user`) albo agent przez szynę agentów (`origin = agent`, patrz 6).
- Dziedziczą projekt, właściciela, drzewo (`root_thread_id`), worker, workspace i katalog.
- **Dwa poziomy:** wątek główny (0) i wątki boczne (1). Wątek boczny nie ma własnych wątków bocznych (`threads_max_depth`); fork wątku bocznego to jego rodzeństwo.
- `interaction_route`: kto odpowiada na zgody i pytania wątku bocznego, użytkownik (`human`) albo agent wątku głównego (`parent`, domyślnie dla wątków tworzonych przez agenta).
- **Bez forka** mogą użyć innego dostawcy i agenta niż rodzic, np. Codex jako reviewer w wątku prowadzonym przez Claude.
- **Z forkiem** muszą zachować dostawcę, bo historia jest w formacie dostawcy.

### Fork: dziedziczenie historii

| | Claude Agent SDK | Codex app-server |
|---|---|---|
| Operacja | `forkSession(sessionId, { upToMessageId })`, operacja na plikach, bez wywołania modelu | `thread/fork { threadId, lastTurnId }` albo nowa sesja z historią Canopy po użyciu sekretu projektu |
| Punkt forka | uuid wiadomości kończącej turę | id tury |
| Ograniczenia | fork nie kopiuje historii cofania (file-history) | nie z tury w toku |

Wspólny mianownik i reguła platformy: **fork zawsze na granicy zakończonej tury** (`completed`, `failed` albo `interrupted`; nigdy z tury w toku).

- `fork_after_turn_id` wskazuje turę źródła. Gdy nie jest podany, baza przypina go przy tworzeniu do ostatniej tury `completed`. Odziedziczona historia nie zmienia się już potem, nawet gdy źródło pracuje dalej.
- `turns.provider_turn_ref` zapamiętuje punkt forka u dostawcy (Codex: id tury, Claude: uuid wiadomości). Worker dostaje go w `ForkSpec`.
- Fork wątku w trakcie tury jest dozwolony. Dziedziczy wtedy stan do ostatniej zakończonej tury.

### Fork od tury („Fork from here”)

Przycisk pod zakończoną turą (obok „Copy answer”) albo „Fork thread” w palecie poleceń (od ostatniej zakończonej tury) tworzy **nowy wątek główny** z historią do tej tury włącznie i od razu go otwiera.

- **Model.** Web, Desktop, iOS i Android przekazują aktualny model, wysiłek i szybkość z kompozytora. Można więc wybrać nowy model i od razu utworzyć fork, nawet jeśli model z dawnej tury zniknął z katalogu. Tekst i załączniki szkicu zostają w źródle.
- **Profil.** Natywny fork zachowuje dostawcę i profil sesji wybranej tury. Gateway stosuje wybór z kompozytora tylko dla tego profilu. Gdy wybór dotyczy innego konta lub klient go nie przesłał, gateway sprawdza ustawienia wątku źródłowego na tym samym profilu. Jeśli są nieaktualne, sprawdza ostatni wybór użytkownika. W razie braku zgodnych ustawień używa wartości domyślnych profilu.
- **Pozostałe ustawienia.** Fork zachowuje projekt, workspace, katalog, instrukcje i zapisany tryb uprawnień wątku źródłowego z chwili tworzenia forka. Full access wymaga workera z capability `full_access`.
- **Typ wątku:** fork użytkownika tworzy wątek główny z osobną pozycją w skrzynce i własnymi wątkami bocznymi. API obsługuje też wątek boczny z forkiem do wybranej tury (`parent_thread_id` + `fork` + `fork_at_turn_id`).
- **Drzewo:** forkowany wątek główny zaczyna własne drzewo (`root_thread_id` = on sam). Baza (migracja 0020) wymaga od niego tego samego projektu, właściciela i workera co źródło (historia dostawcy leży na tym workerze); wątek boczny z forkiem nadal musi być w drzewie źródła.
- **Punkt:** `CreateThread.fork_at_turn_id` to tura z widocznej historii wątku `fork_thread_id`: jego własna albo odziedziczona do jego punktu forka. Tura odziedziczona należy do innego wątku; źródłem forka (`fork_source_thread_id`) staje się wtedy wątek, do którego tura należy — jego historia do tej tury jest dokładnie tym, co widać. Tura musi być zakończona i mieć punkt u dostawcy (`provider_turn_ref`); tura, której dostawca nie zaczął (np. worker odrzucił `StartTurn`), nie ma go, więc gateway odmawia („fork from an earlier turn”). Worker też odmawia (`FORK_POINT_UNKNOWN`), gdy `ForkSpec.after_turn_id` nie ma `after_provider_turn_ref` — nigdy nie kopiuje wtedy całej historii po cichu.
- **Tury nieudane i przerwane:** fork od nich jest dozwolony (historia do tego miejsca; Codex `thread/fork` przyjmuje każdą turę poza tą w toku, Claude kopiuje transkrypt do ostatniego wpisu tury).
- **Po użyciu sekretu projektu w Codexie** wątek główny i boczny zachowują na osi czasu całą historię do punktu forka. Do [nowej sesji Codexa](codex-adapter.md#sekrety-projektu) trafiają wiadomości z Canopy do tej samej granicy, bez wyników narzędzi. Przy długiej historii model dostaje fragmenty.
- **Po przywróceniu z archiwum:** fork Codexa od razu korzysta z zachowanej historii. Wątek źródłowy można pozostawić bez nowej wiadomości.
- **Pochodzenie:** `Thread.fork_source_thread_id`, `fork_after_turn_id` i `fork_after_turn_ordinal`. UI pokazuje „Forked from ‹tytuł› · Turn N” nad własną osią czasu i w panelu wątku.

### Transkrypt bez kopiowania

Zdarzenia źródła nie są kopiowane. Widoczna historia wątku to prefiksy źródeł (rekurencyjnie przez łańcuch forków), każdy do `last_seq` tury forka, plus własne zdarzenia. Zwraca ją funkcja `thread_timeline(thread_id)`. Odziedziczone wiersze mają `inherited = true` i zachowują `thread_id` źródła, więc UI może je oznaczyć.

### Edycja od wiadomości („Edit from here”) — kontrakt

Rewind zachowuje identyfikator, miejsce i ustawienia wątku Canopy. Cofnięta wiadomość
wraca do kompozytora razem ze wzmiankami, cytatami i załącznikami. Wysłanie rozpoczyna
nową turę sprzed tej wiadomości. Nie wykonuje ponownie żadnego starego narzędzia.

Zweryfikowane możliwości przypiętych harnessów:

| Harness | Rzeczywista możliwość | Wybór Canopy |
|---|---|---|
| Claude Agent SDK 0.3.316 | `resumeSessionAt` zachowuje wpis wskazany UUID włącznie. `forkSession({ upToMessageId })` tworzy trwały prefiks bez inferencji. `enableFileCheckpointing` i `rewindFiles(uuid, { dryRun })` obsługują osobno pliki. | Nowa sesja z prefiksem przed wybraną turą; oryginalna sesja zostaje. Pierwsza własna tura bez zachowanej historii zaczyna pustą sesję. |
| Codex 0.164.0 | Przypięte typy mają `thread/revert { threadId, beforeTurnId }`, **nie** `thread/rollback`. Operacja zmienia trwałą historię tylko w trybie paginowanym i nie przywraca plików. `thread/fork { lastTurnId }` zachowuje wskazaną turę włącznie. | Fork do poprzedniej zachowanej tury, pod tym samym wątkiem Canopy. Oryginalna sesja zostaje dostępna do cofnięcia rewindu. |
| Grok CLI 1.0.70, ACP v1 | Dokumentacja CLI opisuje `x.ai/rewind/*`, ale nie podaje kontraktu. Handshake nie ogłasza metod; sprawdzone `x.ai/rewind/list`, `apply` i `restore` zwracają `-32601 Method not found`. Bazowe ACP nie ma rewindu. | Jawne „Edit from here is not available for this agent.” Bez modyfikacji prywatnych plików ani udawania skróconej historii. |

Źródła: typy `sdk.d.ts` z zainstalowanego SDK; [checkpointy Claude](https://code.claude.com/docs/en/agent-sdk/file-checkpointing);
`packages/codex-protocol/src/gen/v2/ThreadRevertParams.ts` oraz
[implementacja przypiętego Codexa](https://github.com/openai/codex/blob/rust-v0.164.0/codex-rs/app-server/src/request_processors/thread_processor.rs);
[ACP Groka](https://docs.x.ai/build/cli/headless-scripting) i dołączone do CLI rozdziały
„Agent mode” oraz „Sessions”. Nie zmieniamy przypiętych wersji.

Gateway egzekwuje właściciela, zapisanie wiadomości i granice historii. Edycja
obejmuje własne wiadomości rozpoczynające turę; steer nie jest osobną granicą harnessu.
Boty, subagenci i odziedziczone wiadomości nie podlegają tej operacji. Nie wolno
przekroczyć granicy celu lub wykonania harmonogramu. Aktywna praca wątku bocznego
wymaga wcześniejszego zatrzymania. „Stop and edit” zatrzymuje bieżącą turę przed
cofnięciem. Potwierdzenie mówi o zatrzymaniu zadań w tle i anulowaniu kolejki,
steerów, oczekujących interakcji oraz ich zaległych dostarczeń.

Jeśli poprzednia tura nie ma zapisanego punktu, gateway dopuszcza edycję ostatniej
własnej wiadomości zatrzymanej przez użytkownika w tej samej sesji i profilu Claude.
Sprawdza to ponownie pod blokadą przy zatwierdzeniu. Brak punktu nie rozstrzyga,
czy Claude otrzymał wiadomość. Worker sprawdza historię SDK podczas podglądu
i ponownie po zatrzymaniu pracy. Gdy znajduje UUID wiadomości, tworzy fork do
wpisu bezpośrednio przed nią. Jeśli przed startem zapisał UUID końca rozmowy,
musi on zgadzać się z tym wpisem. Gdy wiadomości jeszcze nie ma w historii SDK,
wymagamy zgodności zapisanego UUID z ostatnim wpisem. Bez potwierdzonej granicy
historia pozostaje bez zmian. Ta operacja nie cofa plików. Po sukcesie można
np. dodać zdjęcie do odzyskanego tekstu. Wysłanie wymaga osobnej akcji użytkownika.

Domyślnie cofamy wyłącznie historię. Claude oferuje „Conversation and files” tylko
po udanym podglądzie istniejącego checkpointu; pokazuje znane ścieżki. Dotyczy to
plików śledzonych przez narzędzia edycji Claude, nie dowolnych efektów shella ani
edycji subagentów. Stare tury bez checkpointu i Codex pokazują „Files stay as they
are.” Fork Claude nie kopiuje file-history, więc przywracanie korzysta z sesji
źródłowej przed przełączeniem. Nie odtwarzamy zgód ani zadań przy cofnięciu rewindu.

Worker unieważnia generację wszystkich oczekujących startów wątku i czeka na
zakończenie ich przygotowania przed przełączeniem sesji. Blokada obejmuje również
czas przed `turn_started`, gdy start czeka na runtime, sesję lub ustawienia tury.
Adapter sprawdza anulowanie i tożsamość sesji bezpośrednio przed wysłaniem wejścia.
Start wysłany przed blokadą zostaje zatrzymany po opróżnieniu przyjęć. Trwałe zakazy
tur w journalu blokują ich ponowne dostarczenie po reconnect lub restarcie.

Rewind ma trwały zamiar, komendę w outboxie i wynik w journalu workera. Komenda
pozostaje dostarczalna do potwierdzenia, także po TTL zwykłego outboxu. Dłuższe
rozłączenie nie pozostawia wątku trwale zablokowanego. Do rozstrzygnięcia gateway
blokuje nowe wejścia. Commit wyniku przełącza wyłącznie
powiązanie z sesją, profilem i dostawcą oraz oznacza suffix tur jako zastąpiony; nie usuwa zdarzeń, itemów ani
załączników. Trwałe zdarzenie rewindu i upserty tur docierają przez rosnący seq,
również do luster i klientów po reconnect. Nie wymagają pełnego snapshotu.
Domyślna oś czasu ukrywa suffix pod „N messages rewound · Show”. Odczyty dla modelu
pomijają zastąpione tury. Nowa sesja nie zawiera ich nawet po restarcie workera.
Zapisany kontekst generowania tytułu jest czyszczony; ponowne generowanie korzysta
z pierwszej widocznej wiadomości. Wynik wcześniejszego zlecenia tytułu jest unieważniony.
Cofnięcie rewindu jest możliwe przed rozpoczęciem kolejnej tury; przywraca sesję
i widoczność historii, pozostawiając pliki w aktualnym stanie.
Obowiązują te same granice automatyzacji i aktywnych dzieci: dodanie celu lub
harmonogramu po rewindzie blokuje Undo, także zanim powstanie następna tura.

Po zmianie dostawcy worker otwiera zachowaną sesję Claude lub Codexa w profilu
zarejestrowanym dla ostatniej tury prefiksu. Przy pustym prefiksie używa profilu
edytowanej wiadomości. Przywracanie plików wymaga checkpointu Claude w profilu
prefiksu i zgodnego katalogu roboczego. Gdy checkpoint leży po drugiej stronie zmiany
dostawcy, można cofnąć samą rozmowę. Undo wraca do sesji i profilu sprzed operacji.
Worker obsługujący zmianę dostawcy zapisuje generację rewindu lub Undo w trwałym
potwierdzeniu wyniku. Gateway przyjmuje tę generację również przy powtórzeniu ACK po
restarcie. Worker z samym `thread_rewind_v1` może cofnąć początkową sesję. Oczekujące
Undo wymagające nowszej generacji wznawia się po połączeniu zgodnego workera.

Lista tur operacji i seq jej wykonania/cofnięcia są trwałe (`thread_rewind_turns`,
`completed_seq`, `restored_seq`). Fork widzi historię źródła z chwili swojego
punktu: późniejszy rewind źródła go nie zmienia. Nowy fork pomija wiadomości
cofnięte przed swoim punktem. UUID granic Claude zawsze jest powiązany z sesją
zapisaną przy turze; fork SDK zmienia UUID kopii.

Komendy negocjują addytywną capability `thread_rewind_v1`. `WORKER_LINK_PROTOCOL`
pozostaje 1, a starszy worker dostaje odmowę z instrukcją aktualizacji, zanim
powstanie zamiar lub zmieni się historia. Zamrożony UpdateService pozostaje bez zmian.
Web używa zwartego popovera przy akcji z tooltipem „Edit from here”; mobile tej
samej akcji w menu przytrzymania. Ruch korzysta ze wspólnych tokenów.

## 4. Cykl życia wątku i tury

Dla nowego głównego wątku użytkownika z identyfikatorem żądania i nowym
worktree, gateway zapisuje `creating` przed operacjami Git. Wpis ma stałe ID,
ale nie ma jeszcze `cwd`, sesji dostawcy ani pierwszej tury. Zapis docelowego
katalogu, przyjęcie pierwszej wiadomości i komenda startowa tworzą jedną
transakcję. Błąd przygotowania pozostawia wpis `failed` z powodem. Szczegóły:
[worktrees.md](worktrees.md#kompozytor-nowego-wątku).

```mermaid
stateDiagram-v2
    [*] --> creating: INSERT threads
    creating --> idle: thread_ready (provider_thread_id)
    creating --> failed: błąd przygotowania lub dostawcy
    idle --> running: tura z kolejki → StartTurn
    running --> waiting_input: zgoda / pytanie / formularz
    waiting_input --> running: odpowiedź
    idle --> running: tura dostawcy (pobudka po zadaniu w tle)
    running --> idle: turn_finished (completed)
    running --> interrupted: turn_finished (interrupted: użytkownik, drain, restart)
    interrupted --> running: kontynuacja (nowa tura)
    running --> failed: turn_finished (failed)
    failed --> running: ponowienie (nowa tura)
    idle --> archived
    interrupted --> archived
    failed --> archived
```

- **Jedna tura w toku na wątek** (`turns_one_running`). Kolejne wejścia czekają jako `queued` i są wysyłane po zakończeniu bieżącej tury. `queued` z `Turn.dispatched = true` już startuje (komenda w outboxie), więc UI pokazuje ją na osi czasu i scheduler czeka na jej wynik przed kolejną turą. `running` potwierdza zdarzenie workera. Wiadomość może też wejść do tury w toku jako steer ([ui-api.md](ui-api.md#kolejka)).
- `turn_id` generuje gateway przed wysłaniem, więc `StartTurn` jest idempotentne. `client_request_id` deduplikuje ponowione akcje z UI.
- Każda komenda niesie pełny `ThreadSpec` (placement, ustawienia, `provider_thread_id`). Worker może więc wznowić wątek nawet po utracie lokalnego stanu. Baza jest źródłem prawdy, a SQLite workera to dziennik i cache.

### Wznowienie po resecie limitu

Status (2026-12-03, kod źródłowy). Gateway przechowuje wiadomości w kolejce, gdy
natywna instancja Codexa, Claude lub Antigravity ma wyczerpany limit z terminem
resetu. Ostrzeżenie o zbliżającym się limicie nie wstrzymuje wysyłki.

Jeśli taki limit przerwie rozpoczętą turę użytkownika, Canopy kolejkuje jedno
`Continue` w tej samej sesji przed zwykłymi wiadomościami. Kolejne prompty
zachowują kolejność. Gateway zapisuje oczekiwanie w SQLite i sprawdza aktualny
limit profilu przed wysyłką. Po resecie podejmuje próbę w ciągu 15 sekund,
jeśli worker jest dostępny. Jeśli użytkownik odnowi limit u dostawcy wcześniej,
świeży odczyt dostępnego limitu przyspiesza sprawdzenie kolejki, także gdy
dostawca pozostawił pierwotną godzinę resetu. Wciąż wyczerpane okna mogą ją
wstrzymać. Ręczne **Continue with…** dla tej samej tury
zastępuje automatyczne wznowienie. Web i desktop pokazują zaplanowaną
kontynuację jako zegar w wierszu ostrzeżenia o limicie. Wskazówka jest
dostępna po najechaniu, uzyskaniu fokusu lub dotknięciu zegara. Gdy wiersz
nie zawiera odczytu limitu, pokazuje etykietę stanu obok zegara. Dopóki
kontynuacja czeka, pusty edytor ukrywa przycisk **Continue**.

Limity o nieznanym terminie nie uruchamiają automatycznego wznowienia.
Antigravity może raportować niezależne limity grup modeli. Gdy wyczerpała się
tylko część grup, podstawą wstrzymania wątku jest błąd jego własnej tury.
W natywnej instancji Antigravity worker rozpoznaje też samodzielny komunikat
CLI o wyczerpaniu limitu w turze zakończonej przez ACP jako `end_turn`.
Do wznowienia wymaga, by odczyt konta potwierdził wyczerpanie jednej pasującej
puli z terminem resetu zgodnym z komunikatem. Gdy ostatni odczyt wskazuje
zbliżające się wyczerpanie, worker odświeża go przed rozstrzygnięciem.
Jednorazowy tryb uprawnień obowiązuje tylko w pierwotnej turze. Zadania z celem
mają własny cykl życia. [Limity kont](provider-accounts.md#limity-planu-i-dodatkowe-użycie)

### Przyjęcie wiadomości

`SendMessage` ma trzy kroki. Tylko drugi trzyma blokadę wiersza wątku i połączenie z puli:

1. **Sprawdzenia bez blokady**: paragon z `thread_message_receipts` (powtórka zwraca
   zapisane przyjęcie), stan wątku, załączniki, cytaty, wzmianki, `/goal`, model
   i tryb uprawnień. Same odczyty, więc wolne sprawdzenie nie blokuje innych zapisów
   wątku ani nie zajmuje połączenia na czas oczekiwania.
2. **Krótka transakcja przyjęcia**: `FOR UPDATE` na wątku, ponowne sprawdzenie paragonu
   i natywnej deduplikacji (`turns`/`turn_steers` po `client_request_id`), odczyt wiersza
   wątku. Jeśli od sprawdzeń zmieniło się coś, od czego zależą, a co inny zapis zmienia
   pod blokadą tego wątku (archiwizacja, usunięcie, rewind, worker, cwd, dostawca,
   model, `pull_request_revision` dla cytatów z PR, import w toku), sprawdzenia biegną
   ponownie pod blokadą. Odczyt stanu to osobna instrukcja po `FOR UPDATE`, więc widzi
   też zmiany innych tabel zatwierdzone w czasie oczekiwania. Wątki źródłowe cytatów,
   cele wzmianek, katalogi modeli i możliwości workera nie są chronione blokadą tego
   wątku, więc ich kolejność względem wysyłki się nie zmienia; załączniki wiąże
   warunkowy `UPDATE` przy przyjęciu. Potem steer, tura w kolejce z `StartTurn` w outboxie albo `/goal`, i paragon,
   zatwierdzane razem. Kolejność tur i steerów w wątku wyznacza ta blokada; o „turze
   w toku” decyduje odczyt pod nią.
3. **Dostarczenie po commicie**: komendy workera, pump i powiadomienia ruszają dopiero
   po zatwierdzeniu (`ActionContext.defer`), bez transakcji. Wynik zapisują osobne,
   krótkie transakcje obsługi `CommandResult`. Wysyłka do połączonego komputera jest
   przekazywana przed krokiem 1 i lokalnie nie trzyma ani blokady, ani połączenia.

Awaria między krokami nie zostawia półstanu: przyjęcie i paragon powstają w jednej
transakcji, a niedostarczona komenda czeka w outboxie na ponowne połączenie workera
(`StartTurn` jest idempotentne po `turn_id`). Ponowienie z tym samym `client_request_id`
zwraca to samo przyjęcie, także po restarcie gatewaya. Wywołujący, który ma już własną
transakcję (akcje botów, połączone wywołania agentów), obejmuje nią wszystkie kroki jak
dotąd. Testy: `tests/integration/message-admission*.test.ts`.

### Komendy właściciela

Kompozytor głównego i bocznego wątku interpretuje pierwszy znak `!` jako jawną komendę
powłoki. Komenda działa na workerze przypisanym do wątku, w jego cwd workspace'u lub
worktree, dopiero po opuszczeniu kolejki albo przy dostarczeniu steera. Wątek boczny
dziedziczy katalog rodzica także dla tych komend. Agent otrzymuje zapisany wynik,
a nie tekst `!…`; szczegóły: [ui-api.md](ui-api.md#komendy-powłoki-w-kompozytorze).
Wiadomości agentów i botów nie włączają tego trybu.

## 5. Zasoby na workerze

- **Załadowany** wątek ma proces dostawcy w pamięci. Claude: jeden proces CLI na aktywny `query()`. Codex: wątki w jednym procesie `codex app-server`.
- **Utrwalony** wątek ma tylko pliki historii. Wznawiany jest leniwie przy `StartTurn`.
- Worker trzyma limit tur w toku oraz zwalnia bezczynne wątki po czasie (`UnloadThread` albo własna decyzja workera). Wątek z zadaniami w tle albo oczekującymi interakcjami nie jest bezczynny ([execution.md](execution.md#2-aktywność-wątku)). Dzięki trwałości zwolnienie nic nie kosztuje poza ponownym wczytaniem.
- Wiele wątków bocznych w jednym katalogu to wiele procesów naraz. Limit współbieżności jest per worker, a polityka zapisu per katalog (decyzja 1).

## 6. Szyna agentów a wątki boczne

Agenci delegują pracę, tworząc wątki boczne (`spawn_thread`, `origin = agent`, `spawned_by_call_id`), wysyłając do nich kolejne prompty (`send_message`) i sprawdzając ich stan (`get_thread`, `wait_threads`). Natywni subagenci dostawców są domyślnie wyłączeni. Dzięki temu:

- rozmowy agentów są zwykłymi wątkami, które użytkownik widzi w drzewie projektu i może przerwać,
- agent docelowy pracuje na tych samych plikach co wywołujący,
- dla agentów czatowych (runtime `gateway`) cel jest wątkiem bocznym bez workera i katalogu.

Agent wątku głównego może także użyć `start_thread`, aby uruchomić osobną
rozmowę główną z pierwszą wiadomością w dowolnym skonfigurowanym workspace
właściciela. Wątek pojawia się w projekcie docelowym. Pierwsza tura wskazuje
wątek źródłowy i może odesłać mu raport. [Szyna agentów](agent-bus.md#uruchamianie-samodzielnych-wątków)

## 7. Dostęp

- Projekt, jego wątki, tury i transkrypty należą do właściciela projektu. Wątki boczne dziedziczą właściciela.
- Agent globalny użyty w wątku nie daje innym użytkownikom wglądu w ten wątek.
- Workspace może wskazywać tylko worker, do którego właściciel projektu ma dostęp (własny albo współdzielony). Sprawdza to gateway.

## 8. Decyzje do podjęcia

1. **Współbieżny zapis w jednym katalogu.** Wątki boczne dzielą katalog, więc dwie tury mogą jednocześnie zmieniać te same pliki. Opcje:
   - (a) bez ograniczeń, odpowiedzialność użytkownika,
   - (b) **dzierżawa zapisu per katalog:** w danej chwili tylko jedna tura w trybie zapisu, pozostałe tylko do odczytu albo w kolejce (propozycja),
   - (c) wątki boczne domyślnie tylko do odczytu, zapis na żądanie.
2. **Czy projekt może być współdzielony** (członkowie projektu), czy na razie tylko właściciel.
3. **Agenci czatowi w projektach:** czy wątki czatowe zawsze należą do projektu (obecny schemat: tak), czy potrzebny jest kontekst „bez projektu”.
4. **Izolacja przez `git worktree`** — działa, opis w sekcji 9.

## 9. Git worktrees

Izolacja korzysta z osobnych rekordów `worktrees` i `threads.worktree_id`; workspace projektu zostaje
ten sam przy zmianie katalogu przez `switch_worktree`. Git wykonuje worker, ustawienia
i autoryzację rozstrzyga gateway. `spawn_thread` domyślnie dziedziczy worktree rodzica; jawny
`workspace_mode` może wybrać checkout, nowy worktree albo domyślny tryb zakresu. Boty i harmonogramy
korzystają z tych samych ustawień i polityk sprzątania, z ochroną aktywnej pracy i lokalnych zmian.
Szczegóły kontraktu, bezpieczeństwa i etapów: [worktrees.md](worktrees.md).
