# Instalacja agentów z ACP Registry

Stan na 2026-11-28 obejmuje wyszukiwanie w publicznym rejestrze i instalację wybranej wersji na workerze. Dostępność w nightly, beta i stable wynika z promocji opisanych w [zasadach wydań](release.md).

## Wybór workera i wersji

`ListAcpRegistryAgents` i `InstallAcpRegistryAgent` wymagają sesji webowej właściciela albo jego sparowanego urządzenia, prywatnego workera tego właściciela oraz aktywnego WorkerLink z capability `generic_acp_v1`. Dla workera na bezpośrednio połączonym komputerze oba gatewaye muszą udostępniać sobie konfigurację i wynegocjować obsługę operacji. Żądanie trafia wprost do macierzystego gatewaya workera. Trasa przez kolejny komputer jest wyłączona. [Połączone komputery](linked-computers.md)

Wyszukiwanie ma limit 30 sekund, instalacja 10 minut. Komendy korzystają z bieżącego łącza i pomijają outbox gatewaya oraz dziennik workera. Anulowanie RPC właściciela, utrata łącza, zamknięcie workera lub wycofanie udostępnienia konfiguracji anuluje trwające żądanie. Po odzyskaniu połączenia właściciel może ponowić akcję. Ukończona instalacja pozostaje dostępna również wtedy, gdy odpowiedź zginęła w drodze powrotnej.

Worker pobiera indeks stabilny v1 z jednego adresu. Wyszukiwanie ignoruje wielkość liter i porównuje tekst z ID, nazwą i opisem. Odpowiedź zawiera ID, nazwę, wersję i opis wpisów, dla których manifest deklaruje obsługiwaną dystrybucję dostępną na tym workerze. Pusty tekst zwraca pierwszą stronę katalogu. Limit wynosi 128 znaków zapytania i 100 wyników. Indeks może mieć do 2 MiB i 2048 wpisów. Worker przechowuje jeden indeks w pamięci przez pięć minut. [Publiczny indeks](https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json) · [Format rejestru](https://github.com/agentclientprotocol/registry/blob/main/FORMAT.md)

Instalacja przyjmuje ID i dokładną wersję `X.Y.Z`. Worker ponownie pobiera indeks, również przy powtórzeniu wcześniejszej akcji. Zmiana wersji lub usunięcie wpisu wymaga odświeżenia wyboru. Adres artefaktu, nazwa pakietu, argumenty i publiczne zmienne uruchomieniowe pochodzą z ponownie odczytanego manifestu. Przeglądanie katalogu nie instaluje oprogramowania.

## Obsługiwane dystrybucje

Worker sprawdza wariant binarny, następnie npm, a na końcu uv. Nieobsługiwany format lub brak wymaganego narzędzia pozwala wybrać kolejny wariant tego samego wpisu.

| Pole manifestu | Warunki i wynik |
|---|---|
| `distribution.binary` | Worker dopasowuje macOS (`darwin`), Linux albo Windows oraz `aarch64` lub `x86_64`. Na Linuxie z glibc wybiera klucz bez przyrostka, na musl wymaga klucza z `-musl`. Dystrybucja obejmuje archiwum `.tar.gz`, `.tgz`, `.zip` albo sam plik wykonywalny bez rozszerzenia lub z `.bin` czy `.exe`. Nazwa surowej binarki może zawierać numer wybranego wydania. Nazwa może pochodzić również z parametru URL `file`. Dla surowego pliku worker sprawdza sygnaturę ELF, Mach-O lub PE odpowiednią dla systemu. Obsługa pomija archiwa bzip2 i formaty instalatorów. |
| `distribution.npx` | Wymaga lokalnych `node` i `npm`. Pakiet publiczny z npm może mieć nazwę ze scope. Dopuszczalna jest sama nazwa albo `nazwa@X.Y.Z` zgodna z wersją wpisu. Worker wykonuje instalację lokalną z dokładną wersją i zależnościami opcjonalnymi. Prywatny `package.json` zawiera regułę npm `allowScripts` dla wybranego pakietu w tej wersji. Worker sprawdza nazwę i wersję zainstalowanego pakietu oraz wybiera jego lokalny launcher zgodnie z regułami pola `bin` w npm. |
| `distribution.uvx` | Wymaga `uv` z obsługą `venv --relocatable` i lokalnego Pythona (`python3` na Unix, `python` na Windows) zgodnego z wybranym pakietem. Worker przyjmuje nazwę z PyPI, opcjonalnie z `==X.Y.Z` albo `@X.Y.Z`. Tworzy przenośne środowisko wirtualne, instaluje dokładną wersję, sprawdza ją przez `uv pip show` i zwraca lokalny skrypt konsolowy o znormalizowanej nazwie pakietu. |

Parametry `args` i `env` pozostają wartościami literalnymi. Limit to 64 argumenty po maksymalnie 1024 znaki oraz 64 zmienne o wartościach do 2048 znaków. Obowiązują reguły nazw zmiennych profilu natywnego. Wpisy wymagające przekazania w manifeście zmiennych o nazwach związanych z poświadczeniami odpadają przy wyborze dystrybucji. [Środowisko profilu](worker-config.md#81-zmienne-środowiskowe-profilu)

Przykładowo stabilny manifest OpenCode 2.4.2 wskazuje na Linux x86-64 archiwum `opencode-linux-x64.tar.gz` z SHA-256, polecenie `./opencode` i argument `acp`. Wydanie dla Windows używa ZIP i `./opencode.exe`. GitHub Copilot 1.0.117 podaje `@github/copilot@1.0.117` i argument `--acp`. Wersje oraz argumenty do instalacji zawsze pochodzą z aktualnego indeksu.

## Pobieranie i publikacja

Pobranie indeksu i binariów używa HTTPS bez poświadczeń, z weryfikacją publicznych adresów IP także przy każdym z maksymalnie pięciu przekierowań. Limit pobranego artefaktu wynosi 384 MiB. Podany w manifeście SHA-256 musi się zgadzać przed rozpakowaniem. Worker sprawdza ścieżki i typy wpisów. Przyjmuje zwykłe pliki i katalogi, odrzuca dowiązania, ścieżki absolutne, przejścia przez katalog nadrzędny, kolizje nazw i pliki specjalne. Archiwum może zawierać do 16 384 wpisów i rozwinąć się do 1 GiB. Ścieżka ma najwyżej 1024 znaki i 48 części. Worker zachowuje pliki towarzyszące. Polecenie musi być plikiem wewnątrz instalacji pod ścieżką z manifestu albo pod jednoznacznie pasującą ścieżką wewnątrz katalogu wydania.

Instalacja npm lub uv korzysta z publicznego rejestru danego ekosystemu. Dla instalatora worker tworzy prywatny katalog domowy, konfigurację i pamięć podręczną. Środowisko procesu zawiera wybrane ustawienia systemowe i ścieżki narzędzi. Tokeny rejestrów z procesu workera oraz dane logowania z konfiguracji npm, uv i netrc właściciela nie trafiają do wywołania. Odpowiedź do gatewaya zawiera lokalną ścieżkę do programu oraz publiczne argumenty i zmienne z manifestu. Błędy instalatora nie przekazują surowego stdout ani stderr. Właściciel wybiera oprogramowanie zewnętrznego wydawcy, które instaluje się i działa z uprawnieniami konta systemowego workera.

Worker przygotowuje dystrybucję w prywatnym katalogu tymczasowym pod `acp-registry` w swoim katalogu danych. Po sprawdzeniu lokalnego pliku wykonywalnego publikuje całe wydanie przez atomową zmianę nazwy. Równoległe żądania o ten sam wariant czekają na aktywną próbę. Błąd lub anulowanie usuwa katalog tymczasowy. Kolejna instalacja sprząta również niedokończone katalogi starsze niż doba. Poprzednie wersje i gotowe warianty pozostają pod osobnymi ścieżkami.

Menedżer pakietów dobiera zależności przy instalacji. Wątki uruchamiają lokalne polecenie z tego samego drzewa plików. Odczyt katalogu, początek tury i restart workera nie aktualizują wersji ani nie uruchamiają `npx` lub `uvx` po nową kopię. Przejście na nową wersję wymaga ponownego wyboru i instalacji przez właściciela. [Protokół sesji ACP](acp-protocol.md)
