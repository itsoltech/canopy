# Odzyskiwanie pracy z workera z puli

Status (2026-12-26, kod źródłowy). Gateway uwzględnia aktywne
[badanie](autoresearch.md#worker-dane-i-wyniki) podczas oceny bezczynności workera.
Między rundami stan `running` utrzymuje maszyny przypisane do eksperymentu.
Zamówienia [własnej puli eksperymentu](autoresearch.md#maszyny-z-puli) przechodzą
przez kolejkę. Po zakończeniu gateway kieruje te maszyny do odzyskiwania lub
wstrzymania, jeśli nie są zajęte inną pracą. Anuluje też niewykonane zamówienia.
Po pauzie lub zakończeniu o aktywności decydują pozostałe zadania i stan wątków.
Metryki i cache do 256 KiB trafiają do gatewaya. Wybrane pliki wynikowe wracają
na głównego workera przed zatwierdzeniem próby.
Dostępność zależy od [wydania](release.md).

Status (2026-12-13). Gateway wykrywa aktywność i sprawdza wyniki przed automatycznym
usunięciem używanego workera. Przy klonowaniu przez SSH stały worker może
pozostać na innej gałęzi. Dostępność w kanałach wynika z [promocji wydań](release.md).

## Kiedy worker może się zatrzymać

Dzierżawa obejmuje jeden projekt, jedną [kopię workspace'u lub klon z Git](worker-pool-transfer.md),
właściciela, dostawcę i profil. Przy rejestracji może powstać systemowy katalog scratch.
Wyzwalacze SQLite pozwalają związać katalog projektu tylko w stanie `copying`,
po zatwierdzeniu właściwej kopii. Wątek można założyć lub przenieść na tego workera
tylko w przypisanym workspace i stanie `ready`. Dotyczy to też zmiany profilu.
Istniejący wątek może przyjąć turę do kolejki w stanach `stopped` i `starting`.
Uruchomienie tury wymaga `ready`. W trakcie odzyskiwania i usuwania gateway blokuje
nowe tury i nowe polecenia w trwałej kolejce poza zwolnieniem sesji (`unloadThread`).

Gateway sprawdza osobno, czy worker jest zajęty i czy trzeba go obudzić.

- Wybudzenia wymagają m.in. tury w kolejce lub w toku, polecenia czekające na
  zakończenie, niedostarczone odpowiedzi, aktywne cele, powiadomienia z żądaniem
  wybudzenia, transfery i kopie w toku oraz wymagalne wystąpienia harmonogramów
  wskazujące wątek, jego rodzica, workspace lub przygotowywane drzewo robocze.
- Zatrzymanie z powodu bezczynności blokują też pytania i zgody oczekujące na
  odpowiedź, trwające zadania w tle i inne elementy w toku, zmiany dostawcy,
  współpraca z innymi agentami, importy, praca botów, usuwanie drzew roboczych
  i niezakończona obsługa komunikatów na łączu workera. Samo pytanie oczekujące
  na użytkownika nie wymusza startu maszyny.
- Czas bezczynności biegnie od późniejszej z dwóch dat, ostatniej aktualizacji
  dzierżawy lub ostatniej aktywności w bazie. Gateway uwzględnia wątki, tury,
  powiązane polecenia, interakcje, drzewa robocze, transfery i powiadomienia
  z zadań w tle. Sam sygnał obecności workera nie zeruje licznika.

Po okresie bezczynności włączona pula z polityką `ephemeral` przechodzi do
`recovering`. W pozostałych przypadkach worker zatrzymuje się z zachowaniem
dysku. Bezwzględny limit czasu działania może zatrzymać również zajętą maszynę.
Po osiągnięciu limitu trzeba ją wznowić ręcznie. Przy włączonej puli i bez błędu
gateway wznawia zatrzymaną maszynę dla czekającej pracy. Po upływie retencji
może ją również uruchomić w celu odzyskania wyników. Oba starty wymagają miejsca
w puli, budżetu i dostępnego profilu. Praca oczekująca na wykonanie ma pierwszeństwo.

## Powrót do pierwotnego workspace'u

1. Gateway wymaga połączenia z oboma workerami i sprawdza zapisane w dzierżawie
   identyfikatory właściciela, projektu i workspace'ów. Celem jest wyłącznie
   pierwotny workspace na trwałym workerze poza pulami. Dodatkowy workspace
   projektu, obce lub nieprzypisane drzewo robocze oraz aktywny lub wstrzymany
   harmonogram tworzący wątki w kopii blokują automatyczne usunięcie.
2. Przed pierwszym przeniesieniem gateway sprawdza wszystkie rodziny wątków.
   Obowiązują warunki [przenoszenia wątku](thread-transfers.md). Każdy członek
   musi mieć zakończoną pracę i przenośną sesję Claude lub Codexa. Usunięty
   wątek, brak sesji lub plik wymagający decyzji użytkownika przerywa próbę.
3. Gateway blokuje zapisy Canopy w katalogach źródłowych. Porównuje świeżą listę
   drzew Git z katalogiem projektu i katalogami rodzin. Sprawdza też, czy końce
   gałęzi, gałęzi zdalnych i tagów odpowiadają tym drzewom lub istnieją wśród
   końców referencji u celu. Osiągnięcie limitu 2000 różnych identyfikatorów
   w źródle blokuje usunięcie. Jeżeli żadna rodzina nie korzysta z głównego
   katalogu kopii, musi on być czysty. Gateway sprawdza wtedy zgodność HEAD
   z pierwotnym workspace'em. Dla [klonu SSH](worker-pools.md#clone-via-ssh)
   dopuszcza też pierwotnie zatwierdzony commit, jeżeli na stałym workerze
   wskazuje go gałąź lokalna, gałąź śledząca lub lekki tag. W razie potrzeby
   pobierz gałąź na stałym workerze przez `git fetch`. Te same warunki
   obowiązują przy braku wątków.
4. Każda rodzina wraca osobno przez `ThreadTransfers`. Docelowy worker odtwarza
   sesje oraz stan Git w nowym drzewie roboczym, razem z lokalnymi commitami,
   indeksem, zmianami poza indeksem i zwykłymi nowymi plikami. Pierwotny katalog
   roboczy pozostaje bez zmian. Gateway czeka na stan `done` do dziesięciu minut
   na rodzinę i porównuje skrót SHA-256 każdego wyniku ze stanem sprzed przenosin.
   Następnie ponownie sprawdza źródło. Worker bez obsługi skrótu nie może
   potwierdzić wyniku.
5. W transakcji gateway sprawdza ponownie dzierżawę, docelowe drzewa robocze,
   identyfikatory wątków i sesji oraz zakończone transfery. Automatyczne usunięcie
   wymaga potwierdzenia całości i pustego, bezczynnego workera. Gdy w międzyczasie
   pojawi się praca, gateway wraca do `ready`.

## Kiedy trzeba sprawdzić wyniki ręcznie

Nieudane lub częściowe odzyskanie pozostawia dysk i ostrzeżenie przy zatrzymanym
workerze. Wznów go, sprawdź drzewa robocze po obu stronach, zabezpiecz pozostałe
pliki i przenieś pozostałe wątki ręcznie. Rodziny już przeniesione pozostają u celu.
Kolejna próba po zakończonym transferze wychodzącym, również po restarcie gatewaya,
nie zatwierdzi automatycznego usunięcia. Ręczne usunięcie może bezpowrotnie
skasować dane pozostałe na maszynie.

Odzyskiwanie chroni stan obsługiwany przez Git i aktywne sesje dostawcy. Blokują
je m.in. stash, niestandardowe referencje Git, konflikty w indeksie, wpisy oznaczone `skip-worktree` lub
`assume-unchanged`, nieśledzone dowiązania, pliki specjalne, lokalne pliki
wymagające potwierdzenia oraz pliki ignorowane poza standardowymi katalogami
generowanymi. Ignorowana zawartość katalogów takich jak `node_modules`, `build`
i `dist` może zniknąć. Listę określa [polityka kopiowania](../packages/domain/src/workspace-copy.ts).

Gateway widzi zadania i terminale zgłoszone przez workera jako trwające elementy.
Nie monitoruje niezależnych procesów systemowych ani zapisów poza kontrolą Canopy
po ostatnim sprawdzeniu. Transfer nie archiwizuje całego dysku, własnych referencji
Git, refloga, nazw lokalnych gałęzi ani danych poza sprawdzanymi katalogami.
