# Przekazanie projektu workerowi z puli

**Status (2026-12-13).** Kod źródłowy obsługuje migawkę workspace'u i klonowanie
wybranej gałęzi przez SSH dla workerów tego samego gatewaya z SQLite. Boty
i agenci mogą zlecić klonowanie gałęzi dozwolonej w ustawieniach puli.
Dostępność w kanałach wynika z [promocji wydań](release.md).

## Migawka workspace'u

Domyślnie worker dostaje płytki checkout bieżącego commitu Git w katalogu
`/workspace/project`. Obraz workera zapewnia zapisywalny katalog nadrzędny
`/workspace`. Nazwa gałęzi zostaje zachowana, także odłączony HEAD pozostaje
odłączony. Nie trzeba udostępniać poświadczeń do pobrania kodu.

Źródło buduje w prywatnym katalogu osobne repozytorium z indeksem odtworzonym
z drzewa HEAD. Do `git pack-objects` podaje wyłącznie identyfikatory bieżącego
commitu, jego drzew i blobów. Przed przekazaniem sprawdza zbiór obiektów,
`git fsck --strict` i zgodność bajtów każdego pliku z identyfikatorem bloba.
Nie przenosi poprzednich commitów, pozostałych gałęzi, tagów, schowka, reflogów,
oryginalnego indeksu, hooków ani ustawień repozytorium. Konfiguracja powstaje
od nowa bez adresów remote. **Zachowanie identycznego SHA wymaga przekazania
całego bieżącego commitu** wraz z opisem, danymi autora i commitera, adresami
e-mail, czasem, skrótami rodziców i ewentualnym podpisem. Nietypowe nagłówki
(np. osadzony tag) i wykryte poświadczenia w metadanych blokują eksport.

Po włączeniu lokalnych zmian worker źródłowy nakłada na checkout bieżącą
zawartość zmienionych i nowych plików, bity wykonywalności i usunięcia.
Uwzględnia pliki dodane do indeksu, ale nie odtwarza podziału na zmiany
w indeksie i poza nim. Gdy plik edytowano ponownie po `git add`, trafia na cel
wyłącznie ostatnia wersja z dysku oraz wersja z HEAD. Na celu modyfikacje
pozostają poza indeksem, a nowe pliki są nieśledzone. Dotyczy to katalogu
roboczego projektu. Nowy osobny worktree tworzony z commitu zaczyna od HEAD.

### Podgląd i granice ochrony

Podgląd wymaga odczytu plików na źródle. Gateway dostaje SHA commitu HEAD, nazwę gałęzi, liczby
zmienionych i nieśledzonych plików, pominięte ścieżki lokalne oraz skrót
`revision`. Liczniki obejmują też pominięte zmiany. Zmiana nazwy może być
policzona jako usunięcie i dodanie. Git pomija ignorowane pliki nieśledzone
jeszcze przed liczeniem. Dodatkowo `git check-ignore --no-index` wykrywa
zmiany wymuszone przez `git add -f`. Jeżeli samo drzewo HEAD zawiera plik
ignorowany przez reguły zapisane w tym drzewie, eksport kończy się odmową.

- Worker sprawdza nazwy oraz treść. Dla zmian lokalnych i plików nieśledzonych
  stosuje m.in. `copySecret`, wzorce tokenów dostawców, kluczy prywatnych,
  poświadczeń w URL i przypisań sekretów. Podejrzane zmiany trafiają na listę
  pominiętych. Dla istniejącego pliku na celu pozostaje wersja z commitu.
- Wykrycie potencjalnego sekretu w HEAD blokuje całą operację, ponieważ
  pominięcie bloba zmieniłoby identyfikator commitu. Wersjonowane pliki kodu
  i dokumentacji dotyczące sekretów (np. `secrets.ts`, `keys/index.ts`) oraz
  szablony takie jak `.env.example` przechodzą kontrolę treści. Same nazwy
  zmiennych i typy nie są poświadczeniami. Dla testów zapisanych w repozytorium
  skaner rozróżnia m.in. syntetyczne znaczniki testowe i przykładowe adresy URL.
- Kontrola jest heurystyczna. Może odrzucić poprawny przykład lub pominąć
  nierozpoznany sekret, zwłaszcza w danych binarnych, archiwach, własnym
  formacie klucza lub opisach commitów. Przed użyciem puli trzeba sprawdzić,
  czy zawartość projektu i metadane commitu można udostępnić jej operatorowi.

Obsługiwane są repozytoria Git SHA-1 z commitem, przenośnymi ścieżkami i zwykłymi
plikami. Symlinki w HEAD, submoduły, wskaźniki Git LFS i konwersje zmieniające
bajty przy checkout blokują kopiowanie. Przy włączonych zmianach lokalnych
blokują je także m.in. konflikty, `skip-worktree`, `assume-unchanged`, niejednoznaczne
wpisy tej samej ścieżki, dowiązania i pliki specjalne. Limit wynosi 16 MiB
na plik i po 512 MiB na drzewo HEAD i odczytywane zmiany. Obowiązują też
limity listy i manifestu [kopiowania workspace'u](workspace-copy.md).

### Wykonanie

Gateway sprawdza właściciela, aktywny projekt i stały worker źródłowy.
`WorkspaceCopyOperation.pool_snapshot` bez oczekiwanej rewizji wykonuje podgląd.
Przy realizacji żądania źródło buduje migawkę od nowa i sprawdza SHA-256
wiążący katalog, commit, gałąź i wybór zmian. Dla zmian lokalnych wchodzą
do niego także ścieżki, statusy, decyzje o wykluczeniu, tryby i skróty wysyłanych
bajtów. Worker ponownie odczytuje stan przed wydaniem manifestu. Inna rewizja
wymaga odświeżenia podglądu. Po zatwierdzeniu manifestu odczyty dotyczą tylko
prywatnej migawki. Starsze źródło bez tej operacji nie może przejść na pełną
kopię katalogu.

Gateway korzysta ze zwykłej autoryzacji manifestu, ramek, sum kontrolnych,
wznowienia i atomowej publikacji [WorkspaceCopy](workspace-copy.md).
Nie odczytuje ani nie zmienia zapisanego wyboru plików ignorowanych. Dla
workera z puli weryfikuje przy przekazywaniu ramek zgodność przydziału,
właściciela, projektu, źródła i rewizji. Zwykła operacja kopiowania nie może
zastąpić tej migawki. Na źródle podgląd usuwa katalog po sprawdzeniu, a eksport
po zwolnieniu manifestu, upływie 10 minut bezczynności lub zamknięciu workera.
Po awarii worker usuwa pozostałe migawki przy następnym starcie.
[Przeniesienie wątku](thread-transfers.md) jest osobną operacją.

## Klonowanie gałęzi przez SSH

Po wybraniu klonowania w [puli workerów](worker-pools.md) gateway sprawdza
odcisk klucza hosta i pobiera przez SSH zatwierdzony commit wskazanej gałęzi.
Klucz prywatny projektu pozostaje na gatewayu. Worker dostaje **cały commit,
jego metadane i wszystkie wersjonowane pliki**, także pliki ignorowane przez
Git, które trafiły już do repozytorium. W tym trybie Canopy nie skanuje treści
commitu w poszukiwaniu sekretów. Przed zatwierdzeniem trzeba sprawdzić, czy
można je udostępnić operatorowi puli. Zmiany lokalne i nieopublikowane commity
z pierwotnego workspace'u nie wchodzą do klonu.

Przy automatycznym przydziale z klonowaniem przez SSH gateway używa adresu,
odcisku klucza hosta i klucza projektu zapisanych przez właściciela. W wywołaniu
`start_thread` można podać `git_branch`. Bez tego parametru gateway wybiera
gałąź zapisaną w projekcie. W obu przypadkach nazwa musi dokładnie odpowiadać
jednej z 1–64 nazw dozwolonych w puli, z uwzględnieniem wielkości liter.
Wzorce są niedozwolone. Wybór gałęzi dla zadania nie zmienia ustawień projektu.

Gateway odczytuje SHA z `refs/heads/<gałąź>` i ponownie sprawdza wersję
ustawień projektu. Zapisuje w przydziale nazwę gałęzi, SHA i kod HMAC
wiążący je z właścicielem, projektem i konfiguracją SSH. Ręczny podgląd ma
osobny kod HMAC, nawet dla tej samej gałęzi i commitu. Przed pobraniem paczki
gateway sprawdza kod i ponownie odczytuje SHA wybranej gałęzi z serwera.
Jeżeli gałąź wskazuje już inny commit, klonowanie kończy się błędem.

Gateway przekazuje jeden plik `canopy-clone.pack` w ramkach `WorkspaceCopy`.
Worker rezerwuje pusty katalog `/workspace/project`. Operacja
`pool_clone_finish` czeka na zakończenie zapisów i blokuje kolejne operacje
tego transferu. Zwykłe `finish` nie może opublikować paczki. Starszy worker
bez obsługi klonowania wymaga aktualizacji obrazu.

1. Worker sprawdza rozmiar, SHA-256 transferu i sumę samej paczki na dysku.
   W prywatnym katalogu tworzy puste repozytorium i uruchamia `git index-pack`.
   Paczka musi zawierać wszystkie obiekty potrzebne do odtworzenia delt.
2. Worker sprawdza typ i SHA-1 commitu, nazwę gałęzi oraz dokładny zbiór obiektów
   obejmujący wyłącznie ten commit, jego drzewa i bloby. Ustawia granicę historii
   w `.git/shallow`, wykonuje `git fsck --full --strict`, odtwarza indeks i pliki
   oraz porównuje ich bajty z identyfikatorami blobów. Git działa bez konfiguracji
   systemowej i globalnej, hooków, zewnętrznych filtrów i dostępu do sieci.
3. Powstaje jedna lokalna gałąź z zatwierdzonym HEAD. Worker zapisuje w `origin`
   publiczny adres SSH użytkownika `git` bez hasła, tokenu i parametrów. Nie wykonuje
   automatycznego `fetch` ani `push`. Po synchronizacji plików i ponownym sprawdzeniu
   rezerwacji publikuje cały checkout przez zmianę nazwy katalogu.

Obowiązują limity 512 MiB na paczkę i 512 MiB na rozpakowane pliki, 16 MiB
na plik, 100 000 wpisów drzewa oraz 8 MiB na wynik pojedynczego polecenia Git.
Worker odrzuca m.in. nieprzenośne ścieżki, kolizje nazw, symlinki, submoduły,
wskaźniki Git LFS i konwersje zmieniające bajty pliku.

Po przerwaniu zapisu paczki obowiązują reguły [wznawiania transferu](workspace-copy.md).
Jeśli worker zatrzymał się podczas odtwarzania checkoutu, przy starcie usuwa
niedokończony katalog roboczy. Paczkę trzeba wtedy przesłać od początku.
Anulowanie i błąd klonowania zachowują pliki dodane do zarezerwowanego katalogu.
Po publikacji ponowienie `pool_clone_finish` wymaga zgodności sumy transferu,
commitu, gałęzi i adresu oraz tożsamości katalogu.
