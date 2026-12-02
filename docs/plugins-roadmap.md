# Plugins. Plan rozwoju frontendu

Status (2026-12-02, plan). Dokument zachowuje założenia projektowe i scenariusze odbioru dla dalszych prac. Bieżące punkty rozszerzeń, funkcje runtime i działające przykłady opisuje [poradnik Plugins](plugins.md).

## Zakres docelowy

Użytkownik może rozszerzyć dowolną część interfejsu Canopy dostępną przez publiczny katalog komponentów. Plugin może zastąpić cały widok lub pojedynczy element, owinąć istniejący widok własną kompozycją, zmienić jego wygląd, dodać kontrolki albo zbudować funkcję działającą na poziomie całego okna. Autor używa tego samego SDK niezależnie od tego, czy zmienia wiersz listy wątków, composer, sidebar czy kilka ekranów jednocześnie.

Docelowy katalog obejmuje cały interfejs użytkowy web i Desktop na udokumentowanym poziomie kompozycji, od powłoki po samodzielne kontrolki. Jednostką podmiany jest semantyczny komponent, np. wiersz wątku lub pole modelu. Powłoka zaufania Canopy obejmuje potwierdzenia, zarządzanie pluginami, dostęp awaryjny i wskaźnik aktywnego trybu przechwytywania wejścia. Te elementy pozostają dostępne również przy podmianie całej części użytkowej. [Architektura](architecture.md) · [Granice Desktopu](desktop.md#granice-i-zgodność)

## Docelowy publiczny kontrakt

| Mechanizm | Możliwości pluginu | Odpowiedzialność Canopy |
| --- | --- | --- |
| `components.replace` | Dostarczyć kompletny własny widok dowolnego opublikowanego komponentu | Wybrać aktywną implementację, przekazać typowany kontekst i podstawić widok w zwykłym miejscu |
| `components.wrap`, `components.decorate` | Otoczyć komponent własnym UI, dodać kontrolki, zmienić wybrane style i obszary layoutu | Ustalić kolejność, przypisać geometrię i zapewnić dostępność |
| `theme`, `layers` | Zdefiniować motyw i własne sceny pod lub nad treścią, od jednego komponentu po całe okno | Zastosować tokeny i reguły kontrastu, ustawić kolejność warstw i udostępnić rozmiary powierzchni |
| `views`, `settings` | Dodać własny ekran lub panel, element nawigacji i konfigurację pluginu | Przydzielić adresy i miejsce w nawigacji, zarządzać fokusem i prezentować formularze ustawień |
| `commands`, `input`, `events` | Dodać polecenia, przypisania skrótów, nazwane tryby wejścia i reagować na zmiany aktywności, widoku, rozmiaru lub schematu kolorów | Rozstrzygać konflikty skrótów, sprawdzać zgody i aktywny kontekst, dostarczać zdarzenia w zakresie deklaracji |
| `graphics`, `audio` | Rysować własne sceny 2D, odtwarzać animacje i dźwięk z pakietu | Renderować i odtwarzać w ramach budżetów, respektować ograniczenie ruchu oraz ustawienia dźwięku |
| `storage`, `actions` | Zachować ustawienia i stan pluginu, wywołać operacje określone przez kontrakt danego komponentu | Walidować dane i uprawnienia, egzekwować zakres i wykonać operację przez zwykłą ścieżkę Canopy |

Publiczne ID, wersje kontraktów, konteksty, akcje i obsługiwane właściwości pochodzą z jednego rejestru używanego przez hosta i generującego typy SDK oraz katalog dla autorów. Do pracy z katalogiem proponowana jest lokalna inspekcja UI w trybie tworzenia pluginu. Wskazanie elementu pokazuje identyfikator, dozwolone operacje i przykładową deklarację. Metadane mówią też, który kontrakt pojawi się w kolejnej wersji albo czym zastąpiono wycofywany.

```mermaid
flowchart LR
    M[Manifest i zgody] --> R[Rejestr komponentów i warstw]
    R -->|Typowany model i zdarzenia| J[Izolowany JS pluginu]
    J -->|Drzewo UI lub scena| V[Walidator i renderer Canopy]
    J -->|Prośba o akcję| A[Kontrola zakresu i uprawnień]
    A --> C[Standardowa akcja Canopy]
    V --> W[Komponent lub warstwa w aplikacji]
```

### Jak podmieniać komponenty

- Wspólny resolver znajduje implementację po publicznym ID i opcjonalnym zakresie, takim jak cały profil, trasa lub wybrana instancja. Kod aplikacji montuje przez niego standardowy widok albo zweryfikowaną podmianę. Resolver można podłączyć na różnych poziomach drzewa, w tym w korzeniu powłoki oraz w wielokrotnie używanym wierszu listy. Nowe punkty rejestruje się tym samym mechanizmem.
- Przy braku aktywnej podmiany host montuje wbudowany widok bez uruchamiania silnika JS. W listach uruchamia renderowanie pluginu tylko dla zamontowanych wierszy i ponownie używa sprawdzonych widoków do zmiany modelu. Współdzielenie interpretera jest możliwe tylko dla widoków tej samej instalacji, okna i kontekstu danych. Rejestr sprawdza, do którego montowania i której rewizji modelu należy wynik.
- Komponent publikuje minimalny model widoku, dozwolone akcje, zachowywany stan i opcjonalne punkty montowania potomków. Dostęp do prywatnych pól jest uprawnieniem. Host rozwiązuje tożsamość komponentu i zasobu, a operacje podlegają zwykłym regułom Canopy. Dla przykładu widok listy może wołać operację otwarcia wątku, a własny composer korzystać z kontraktu szkicu i wysyłania. Reguła obowiązuje również wtedy, gdy własny widok różni się całkowicie od wbudowanego. [Szkice i wysyłanie](ui-api.md#szkice-kompozytora-i-przekazywanie-między-urządzeniami)
- Podmiana może wyrenderować własne drzewo, osadzić publiczne elementy Canopy i zdecydować, gdzie zachować punkty potomne. Gdy rodzic wybiera własne drzewo, rozszerzenia niezamontowanych potomków nie mają gdzie się wyświetlić. Settings pokazuje takie kolizje. Na daną instancję przypada jedna aktywna podmiana wybrana przez użytkownika. Dekoracje mogą się składać, a host stosuje zapisaną kolejność i reguły warstw.
- Rejestr wskazuje, które części mają stabilny kontrakt, a raport pokrycia zestawia listę ekranów i komponentów z planem ich włączenia. Pierwsze adaptery muszą objąć różne rodzaje komponentów. Po próbie technicznej prace dzielimy według istniejących obszarów produktu i współdzielonych komponentów. CI porównuje katalog z inwentarzem punktów montowania, sprawdza zgodność publicznych ID i wymaga podania przyczyny dla elementu spoza katalogu, np. zaufanego potwierdzenia. Wąskie adaptery domenowe opisują semantykę. Wykonanie, rejestracja i podmiana pozostają wspólne.

### Dwa sposoby budowania widoku

1. **Komponenty Canopy.** Autor składa własny układ z elementów takich jak `Button`, `Input`, `List`, `Menu` i `Stack`. Host używa istniejącego kitu, motywów, zdefiniowanych wariantów i obsługi fokusu. To domyślna ścieżka dla paneli i modyfikacji, które mają wyglądać jak część aplikacji. [Skala interfejsu](ui-scale.md) · [Karty deklaratywne](agent-visuals.md#3-visuals-format-i-gotowe-komponenty)
2. **Widok programowalny.** Autor definiuje własne drzewo elementów i reaguje na jego zdarzenia w JS. Publiczny opis widoku obejmuje m.in. flex i grid, tekst, obrazy, semantykę i ograniczony zestaw typowanych stylów, np. kolory, gradienty, odstępy, pozycjonowanie we własnym obszarze i transformacje. Scena 2D daje swobodę rysowania kształtów, obrazów i cząstek. Oba rodzaje widoku można mieszać, a kod autora może składać w nich własne komponenty z użyciem typów i funkcji SDK. Host waliduje drzewa i aktualizacje, używa zasobów wskazanych po kluczach z paczki i ogranicza elementy do przydzielonych obszarów. Elementy użytkowe dostają nazwy dostępne i obsługę klawiatury, a czysta dekoracja może być pomijana przez technologie asystujące.

Canopy utrzymuje pozycję fokusu i stan operacji przy przełączeniu podmiany, zgodnie z kontraktem komponentu. Dla composera oznacza to ten sam szkic i załączniki. Dla listy oznacza np. zachowanie zaznaczenia i przewijania. Błędna, spóźniona lub niezgodna podmiana przechodzi na wbudowany widok.

## Dwa scenariusze odbioru platformy

### Motyw obejmujący całe okno

Pakiet testowy odtwarza zachowanie sceny z #1531 za pomocą API wspólnego dla innych motywów. Umieszcza wariant dzienny lub nocny pod stabilnym obszarem aplikacji, dekoruje drzewo sidebara i rysuje wspólny opad nad widokami New thread, Threads i Bots. Warstwa okna zachowuje położenie sceny przy nawigacji, osobna dekoracja śledzi geometrię sidebara także po otwarciu szuflady nawigacji w wąskim webie. Plugin ma żywy podgląd, własny przełącznik i opcjonalny harmonogram według czasu lokalnego. Host dostarcza schemat kolorów, widoczność okna, rozmiary obszarów i informację o ograniczeniu ruchu. Animacja zatrzymuje się po wyłączeniu, a w wymuszonych kolorach konfiguracja dekoracji może ograniczyć się do standardowego wyglądu.

Warunek odbioru to równoważny efekt działający z lokalnej paczki na publicznym SDK, ze stabilnym położeniem między trasami oraz bez przechwytywania kliknięć i przewijania. Odbiór obejmuje oba motywy, szeroki widok, otwarty wąski sidebar i przywrócenie domyślnego wyglądu. Kontrakt obejmuje ogólne warstwy, geometrię, zasoby i ustawienia. [Scena świąteczna #1531](https://github.com/itsoltech/canopy/pull/1531) · [Wcześniejszy revert #1530](https://github.com/itsoltech/canopy/pull/1530)

### Interaktywny efekt typu „pejcz”

Pakiet testowy rejestruje polecenie i opcjonalny skrót z sekwencją klawiszy, np. trzykrotne `P`, do wejścia w tryb zabawy. W aktywnym trybie host dostarcza pozycję i ruch wskaźnika oraz jawnie przekazuje ruch lub kliknięcie w zadeklarowanym obszarze. Plugin interpretuje gest, rysuje krzywą, ślad i cząstki na canvasie i prosi hosta o odtworzenie krótkiego dźwięku z pakietu. Host pokazuje stan wejścia oraz obsługuje `Esc`, wyciszenie i powrót do zwykłego sterowania. Sekwencja działa poza polami edycji, a własna komenda tekstowa może działać w interfejsie pluginu. Poza aktywnym trybem wskaźnik i kliknięcia obsługuje zwykły interfejs.

Scena działa lokalnie przez publiczne API. Jeśli autor chce synchronizować efekt między chętnymi uczestnikami, późniejszy kontrakt `channels` może dostarczać krótkotrwałe zdarzenia z jednego autoryzowanego pokoju. Wejście do pokoju jest osobną zgodą. Gateway sprawdza uczestnictwo, wersję protokołu, typ i rozmiar zdarzeń oraz częstotliwość. Przykładowy pakiet przesyła opis efektu do odtworzenia u odbiorcy, np. znormalizowane położenie i wariant animacji. Dostęp do danych Canopy nadal wynika z oddzielnego kontraktu zdarzeń i grantów.

Warunek odbioru to stworzenie lokalnego efektu z animacją, kliknięciem, dźwiękiem i wyciszeniem oraz powrót do działającego UI po zakończeniu trybu. Synchronizacja ma odrębny odbiór z dwoma klientami i kontrolą zakresu. Oba scenariusze są testami możliwości SDK. Paczki odbiorowe są instalowane jawnie w środowisku testowym.

## Środowisko, uprawnienia i dystrybucja

- **Pakiet.** Użytkownik importuje lokalny ZIP albo paczkę z publicznego repozytorium Git. Obie ścieżki używają `canopy.plugin.json`, opcjonalnego zbudowanego pliku JS i zasobów pod kluczami. Podgląd pokazuje wszystkie żądane operacje i miejsca instalacji przed uruchomieniem kodu. Import sprawdza typy, limity, ścieżki, kolidujące nazwy i rozmiar po rozpakowaniu. Canopy przypina digest paczki do zgody. Nowy digest wymaga zatwierdzenia, również jeśli autor użył tego samego numeru wersji. Nazwa wydawcy z niepodpisanego manifestu jest deklaracją autora.
- **Izolacja.** Kandydatem jest przypięty QuickJS w WebAssembly w zaufanym Dedicated Workerze Canopy. Kod pluginu jest danymi dla interpretera. Dostaje obiekty własnego programu, model udostępniony przez hosta i typowany most metod. Dostęp do DOM aplikacji, poświadczeń, sieci, plików, Node i Electron IPC pozostaje po stronie hosta. JS wysyła opisy widoków, scen oraz operacji. Host ponownie waliduje każde żądanie przed użyciem. Izolację i działanie na wspieranych klientach potwierdza próba techniczna. [Granice istniejącego podglądu HTML](agent-visuals.md#9-własny-html-render_html)
- **Życie instancji.** Deklaracje statyczne działają bez JS. Dla jednorazowych akcji uruchamiamy świeżą instancję. Aktywny widok lub jawnie włączony efekt może utrzymywać własny izolowany stan przez czas sesji. Zmiana gatewaya lub odpowiedniego kontekstu, utrata widoczności i wyłączenie pluginu kończą albo wstrzymują pracę według kontraktu. Host sam interpoluje animacje i renderuje typowane polecenia. Do JS przesyła zagregowane zdarzenia lub przydziela ograniczony czas aktualizacji. Limity obejmują CPU, pamięć, tempo zdarzeń, sceny, rozmiar pakietu, magazyn i audio. Przekroczenie budżetu przywraca działanie widoku bez pluginu.
- **Zgody.** Uprawnienia opisują osobno miejsca podmiany, dostęp do danych lub operacji, wejście i dźwięk. Host wiąże je z profilem, celem gatewaya, instalacją, digestem i rewizją decyzji. Zmiana kontekstu lub cofnięcie zgody odcina oczekujące wywołania. Rewizja jest sprawdzana przy zatwierdzeniu zapisu i przed wydaniem odpowiedzi, także między oknami. Pozostałe źródła danych lub operacje serwerowe otrzymują oddzielne kontrakty oraz sprawdzenia właściciela, grantu i zasobu w gatewayu. [Granty](connectors.md) · [BFF i gateway](ui-api.md#1-architektura)
- **Granica zaufania.** Powłoka może przypisać widokowi nazwę pluginu, pokazać konflikt lub zablokować tryb wejścia. Zgody, dane uwierzytelniające, ostrzeżenia bezpieczeństwa, awaryjne wyłączenie i natywne kontrolki systemu obsługuje zaufany klient. Widok pluginu może zastąpić UI zwykłej operacji. Gdy operacja wymaga potwierdzenia lub wyższego uprawnienia, host samodzielnie pokazuje zaufane potwierdzenie.
- **Zarządzanie.** Proponowane Settings → Plugins pokazuje aktywne podmiany i warstwy, źródło, wersję, uprawnienia, konflikty i ostatnią przyczynę awarii. Użytkownik może wyłączyć pojedynczą integrację lub wszystkie pluginy, wrócić do wcześniejszej wersji i odzyskać standardowy interfejs z wejścia awaryjnego. Import, zgody i zapisane dane dotyczą bieżącego profilu klienta. Magazyn jest wydzielony według połączenia, instalacji i zakresu danych. Wspólne ID w manifeście oznacza konflikt do rozstrzygnięcia i samo nie daje dostępu do poprzedniego magazynu. [Zakresy ustawień](settings-map.md)
- **Dalsza dystrybucja.** Katalog i synchronizacja instalacji między urządzeniami mają odrębne etapy. Wymagają zweryfikowanej tożsamości wydawcy, podpisanych wersji i odwoływania niebezpiecznych paczek. Mobilne UI może przyjąć te same kontrakty po sprawdzeniu natywnego renderowania i zasad dystrybucji kodu. Wtyczki środowisk agentów nadal używają kontraktów swoich harnessów. [Agent environment](agent-environment.md#biblioteka-i-przypisania) · [Canopy mobile](mobile.md)

## Kolejność wdrożenia

| Etap | Zakres | Warunek odbioru |
| --- | --- | --- |
| 0. Próba techniczna | Wykazać izolację, sterowanie budżetem i działanie Wasm w realnych klientach web i Desktop. Sprawdzić dostępność, wydajność i sposób aktualizowania silnika. | Skrypt korzysta wyłącznie z mostu, a przekroczenie limitu kończy instancję z responsywnym UI i poprawnym powrotem do standardowego widoku. Ustalić mierzalne budżety startu, pamięci i klatek na podstawie prototypu. |
| 1. Kontrakt podmiany | Import, resolver, katalog ID, SDK i widok zarządzania. Pierwsze adaptery dla powłoki, kompozycji złożonej i wspólnej kontrolki lub wiersza. | Przykładowy pakiet podmienia komponenty na różnych głębokościach tą samą deklaracją, z zachowaniem przypisanych operacji i powrotem do wbudowanego UI. |
| 2. Warstwy i interakcje | Typowany widok, własne ekrany i ustawienia, style, zasoby, cykl życia, geometrię, kanał wejścia, animację 2D i audio. | Obie paczki odbiorowe przechodzą scenariusze w przeglądarce i Desktop. Każda używa tych samych publicznych mechanizmów co inne pluginy. |
| 3. Pokrycie frontendu | Udostępnić publiczne kontrakty dla kolejnych obszarów, użyć adapterów wspólnych kontrolek i uruchomić raport pokrycia. | Każdy punkt montowania w inwentarzu docelowego UI użytkowego ma zweryfikowany publiczny kontrakt lub uzasadniony wpis granicy zaufania. Przykładowa podmiana z obszaru spoza obu scenariuszy działa bez zmian hosta. |
| 4. API współdzielone | Według priorytetów dodać typowane odczyty, zdarzenia, kanały współpracy i dystrybucję. | Dane i komunikaty przechodzą wyłącznie w ramach autoryzowanego zakresu, także po rozłączeniu, aktualizacji lub odebraniu grantu. |

Tabela przedstawia pierwotny podział prac. Obsługiwane kontrakty opisują [referencja API v1](plugins-api.md) i [poradnik](plugins.md). Dostępność według [procesu wydań](release.md).

Sprawdzenia bezpieczeństwa obejmują odrzucanie manipulacji pakietem, izolację interpretera i danych między instalacjami, zatrzymanie przeciążonego widoku i cofnięcie zgody w trakcie wywołania z innego okna. Odbiór UI w rzeczywistej przeglądarce i Electronie obejmuje także konflikty zagnieżdżonych podmian, fokus, edycję i wprowadzanie IME, zakończenie trybu interaktywnego po odebraniu fokusu oraz przywrócenie standardu bez utraty stanu. Próba przykrycia zaufanego potwierdzenia warstwą pluginu i przejęcia awaryjnego skrótu musi zostać odrzucona przez hosta. [Przegląd UI](ui-review.md)
