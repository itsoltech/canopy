# Izolacja konfiguracji workera z puli

**Status (2026-12-27).** Automatyczne pule EC2 i Hetznera mają osobne klucze SSH i TLS dla każdej maszyny. Właściciel może współdzielić klienta OAuth Tailscale między pulami. W kodzie źródłowym gateway z SQLite rozdziela poświadczenia infrastruktury i konfigurację agenta także podczas testu workera. Prywatny klucz SSH projektu pozostaje na gatewayu. Właściciel może ograniczyć [automatyczny dostęp do puli](worker-pools.md#delegowanie-pracy) do wybranych botów, projektów i gałęzi. Dostępność w nightly, beta i stable zależy od [wydania](release.md).

## Klucz SSH projektu

Przy [klonowaniu z repozytorium](worker-pools.md#clone-via-ssh) gateway generuje osobny klucz Ed25519 dla projektu. Klucz instalatora workerów pozostaje niezależny. Gateway szyfruje klucz prywatny w SQLite kluczem wyprowadzonym z `CANOPY_SECRETS_KEY`, właściciela, projektu, rewizji, klucza publicznego i ustawień repozytorium. Klient otrzymuje tylko część publiczną i jawne ustawienia. Nadanie i odebranie uprawnień do repozytorium odbywa się na serwerze Git.

Gateway sprawdza przypięty odcisk hosta przed uwierzytelnieniem i wywołuje wyłącznie `git-upload-pack` dla zatwierdzonego repozytorium. Zgoda na pobranie commitu wiąże jego SHA z konfiguracją projektu za pomocą HMAC. Gateway buforuje paczkę Git do 512 MiB w prywatnym pliku tymczasowym na czas transferu. Na systemach POSIX usuwa nazwę pliku od razu po otwarciu, na Windows po zamknięciu pliku. Zadbaj o miejsce i prywatność katalogu tymczasowego. Po awarii na Windows sprawdź go pod kątem pozostałych paczek.

## Poświadczenia puli z kreatora

Gateway szyfruje poświadczenia infrastruktury w SQLite przy użyciu AES-256-GCM. Klucz wyprowadza z klucza instalacji, identyfikatora właściciela, identyfikatora puli i publicznej konfiguracji. Opisy, adresy i nazwy obrazów są jawne. Wpisuj sekrety tylko do przeznaczonych dla nich pól. Odczyt konfiguracji zwraca nazwy zapisanych pól poświadczeń. Do obsługi infrastruktury gateway używa wbudowanego sterownika lub przekazuje dane przez standardowe wejście zaufanego, zainstalowanego przez operatora adaptera.

Worker nie dostaje poświadczeń infrastruktury w konfiguracji agenta. Także podczas **Test worker** otrzymuje jednak klucz i sekrety wybranego profilu. Dopuszczaj wyłącznie zaufane obrazy. Test przechodzi z rejestracji do usuwania bez otwierania dostępu do projektu ani przyjmowania tur.

### Automatyczne maszyny w chmurze

Dla [EC2 i Hetznera](worker-pool-cloud.md) gateway szyfruje w SQLite dane transportu, w tym prywatne klucze SSH i TLS. Klucz szyfrujący zależy od instalacji, właściciela, puli i generacji konfiguracji. Przekazanie maszyny z rezerwy zachowuje tożsamość maszyny. Klucze są niezależne od dostępu do repozytorium i konta chmurowego.

Dostawca widzi w danych inicjalizacji klucz publiczny klienta SSH i losowy sekret służący do potwierdzenia klucza hosta. Dostęp do tych danych i do administracji VM wymaga zaufania. Przy pierwszym połączeniu gateway żąda potwierdzenia HMAC klucza Ed25519 hosta, zanim przekaże skrypt instalacji. Potem sprawdza przypięty klucz. Zaproszenie jednorazowe i odcisk TLS trafiają na stdin przez SSH. Systemd ogranicza dostęp procesów instalacji, rejestracji i workera do adresów metadanych. Tunel kieruje ruch tylko do wydzielonego serwera TLS obsługującego rejestrację, połączenie workera i aktualizacje.

### Tailscale

Gateway szyfruje [wspólny sekret OAuth](worker-pools.md#tailscale-dla-pul) oddzielnym kluczem wyprowadzonym z klucza instalacji, identyfikatora właściciela i rewizji ustawień. Wysyła go wyłącznie do API Tailscale. Klient Canopy dostaje rewizję, a środowisko wykonawcze jednorazowy klucz dołączenia urządzenia. Przy zdalnym Dockerze na stałym workerze host otrzymuje go przez przejściowe zapytanie uwierzytelnionego WorkerLink. Gateway nie zapisuje go w kolejce poleceń.

Klucz dołączenia może przejść przez API dostawcy i zaufany adapter. Nie rejestruj stdin ani treści żądań. Przy trybie użytkownika procesy działające na tym samym koncie mogą mieć dostęp do gniazda Tailscale. Ogranicz uprawnienia tagu po stronie Tailscale do właściwego portu gatewaya. Wyczyszczenie konfiguracji w Canopy nie unieważnia wydanych kluczy ani istniejących sesji w Tailscale.

## Rejestracja i czas dostępu

Przed przekazaniem zaproszenia maszynie gateway wiąże jego identyfikator z dzierżawą w `worker_pool_leases`. Wymiana tokenu działa tylko w stanie `enrolling`, dla tego samego właściciela i z dostępnym profilem. Obowiązują też [zwykłe zasady ważności i jednorazowości tokenu](worker-config.md#tokeny-i-zarządzanie-dostępem).

W jednej transakcji gateway tworzy workera z pustą konfiguracją, zużywa zaproszenie i zapisuje przypisanie workera do dzierżawy przez wyzwalacz SQLite. Dopiero wtedy wylicza pierwszą konfigurację dostawcy. Nie kopiuje tagów z zaproszenia. Powiązanie zaproszenia i dzierżawy musi pozostać w bazie przez cały okres istnienia workera, również po zamknięciu dzierżawy.

Gateway sprawdza uprawnienie przy synchronizacji instancji oraz przed wysłaniem [WorkerConfig](protocol.md#konfiguracja-zdalna) po połączeniu lub zmianie ustawień. Dopuszcza stany `enrolling`, `copying`, `ready`, `stopping`, `starting` i `recovering`. W innych stanach oraz przy niespójności identyfikatorów lub właścicieli konfiguracja nie zawiera profili. Worker z puli nigdy nie przechodzi na ustawienia **All workers**.

## Co trafia na maszynę

- Dzierżawa wskazuje dokładnie jedną parę dostawcy i identyfikatora profilu. Może to być Claude albo Codex z własnym profilem właściciela podłączonym do zapisanego, zgodnego proxy. Wbudowany profil `native`, proxy przypisane do innego workera i logowanie urządzenia są wykluczone.
- Worker dostaje aktualny adres i klucz proxy, publiczne ustawienia transportu Codexa oraz zmienne tego profilu, **w tym zmienne oznaczone jako sekret**. Do puli warto utworzyć osobny profil i użyć klucza z limitem. Zmiana klucza lub zmiennych w tej instancji dotyczy również działających dzierżaw. Sekret zarządzania proxy pozostaje w gatewayu.
- Gateway buduje konfigurację z bieżącej definicji profilu i proxy. Przed odszyfrowaniem sprawdza właściciela sekretów. Pomija nadpisania workera, ścieżki, argumenty uruchomienia, pliki ustawień CLI, dodatkowe katalogi importu i odziedziczony harmonogram sprawdzania aktualizacji CLI. Wyłącza logowanie urządzenia. Dodatkowy wyłączony wpis `native` bez danych logowania blokuje automatyczne utworzenie profilu przez starszą logikę workera.
- Worker nie uczestniczy w synchronizacji środowiska agentów. Nie dostaje biblioteki instrukcji, skilli ani pluginów, także tych skierowanych do wszystkich komputerów. Nie przyjmuje tagów ani sesji instalatora skilli. Ustawienia przypisań instancji do zwykłych workerów pomijają go.

## Granice ochrony

Te reguły dotyczą konfiguracji wysyłanej przez gateway. Obraz maszyny, zawartość przenoszonego projektu, dane wątku oraz [sekrety udostępniane na czas zadania](secrets.md) mają osobne źródła i zasady dostępu. Obraz powinien być wolny od prywatnych plików, zmiennych i loginów CLI. Zakończenie dzierżawy blokuje kolejne wydanie konfiguracji z sekretami. Nie usuwa z pamięci obcego procesu wcześniej przekazanego klucza. Ostateczne odcięcie dostępu wymaga zatrzymania maszyny i w razie potrzeby unieważnienia klucza u dostawcy.
