# Statystyki użycia Canopy

Status (2026-12-12, kod źródłowy). **Compare answers** w webie i Desktopie
pokazuje czas tury i koszt z jej końcowego raportu.
[Zakres danych](#czas-i-koszt-w-porównaniu-odpowiedzi)

Status (2026-12-12, kod źródłowy). Worker odczytuje stawki tekstowe dla
`gpt-6.3-astra` i innych modeli, których cennik w models.dev zawiera też
mnożniki audio i Batch. Jeśli w katalogu brakuje modelu, worker sprawdza
go ponownie przy pierwszym użyciu po upływie godziny.
[Wycena odpowiedzi Codexa](codex-adapter.md#szacunek-równowartości-api-openai)

Status (2026-12-04, kod źródłowy). Aplikacja mobilna otwiera **Activity** z ikony
kalendarza obok **Usage**. Raport pokazuje sumy oraz statyczną mozaikę dziennych
tur z całego okresu, ułożoną w dwa pasy. [Activity na iOS i Androidzie](mobile.md#statystyki-aktywności)

Status (2026-12-02, kod źródłowy). Web i Desktop mają widok **Activity** pod ikoną
kalendarza obok **Usage**. Pokazuje ostatnie 365 dni UTC i pozwala udostępnić
kartę z logotypem Canopy i gradientem w wybranym układzie i stylu.
SQLite zachowuje liczniki po usunięciu historii.
[Statystyki aktywności](#statystyki-aktywności)

Status (2026-12-03, kod źródłowy). **Usage → Breakdown → Activity** pokazuje
osobny wiersz **Advisor** z kosztem w USD lub sumą tokenów wejścia i wyjścia.
Gateway przypisuje zużycie do modelu i dostawcy konsultacji. Osobny licznik
pozwala rozliczyć konsultację także wtedy, gdy główny agent używa tego samego
modelu. Migracja SQLite do wersji 9 wydziela wcześniejsze konsultacje na podstawie
zachowanych liczników. Zużycie konsultacji, których liczniki zostały usunięte,
pozostaje w kategorii **Threads**. [Doradca wątku](threads.md#doradca-wątku)

Aktualizacja (2026-11-25): raporty tokenów Antigravity z odpowiedzi ACP
`session/prompt` zawierają szacunki według cenników API Google i Anthropic
dla rozpoznanych modeli. [Adapter Antigravity](antigravity-adapter.md)

Status (2026-11-28): zaimplementowane agregaty zużycia w gatewayu, raporty
harnessów, niezależne szacunki według stawek API modeli, wybór kosztu per licznik,
API `GetUsageStats`, synchronizacja źródeł połączonych komputerów oraz modal
Usage z jedną kwotą kosztu i podziałem według workera, aktywności oraz poszczególnych botów,
a także podsumowanie w dolnej części szyny nawigacji (na mobile w stopce sidebara) z miejscem na liczniki i informację o pokryciu rezerwowanym przy otwarciu.
Po zmianie dostawcy gateway przypisuje raport do dostawcy zapisanego przy przyjęciu tury,
również gdy korekta licznika dotrze po rozpoczęciu pracy w następnej sesji.
W web i desktopie modal zachowuje widoczny raport podczas zmiany zakresu lub filtra.
Popover Usage na dole szyny nawigacji w web i desktopie pokazuje sumę tokenów wejściowych i wyjściowych
oraz koszt w USD za ostatnie 30 dni kalendarzowych UTC. Z podsumowania można otworzyć pełny raport.
Web, desktop i [aplikacja mobilna](mobile.md#raport-usage) pokazują w raporcie Usage skrócone liczby tokenów i dzienny wykres według dostawcy.
Podsumowanie informuje o raportach bez kosztu, a sekcja **Recording gateways** pokazuje pokrycie źródeł.
W web/desktop data wybrana na wykresie ma oznaczenie UTC. Dla jednego dnia oś nie powtarza daty na obu końcach. Przy nawigacji klawiaturą po kilku dniach pojawia się wskazówka o strzałkach.
Otwarty modal i podgląd w szynie nawigacji w web i desktopie samodzielnie
odświeżają dane. Cyfry kosztu i sumy tokenów w podglądzie oraz cyfry w podsumowaniu
modalu animują się przy otwarciu i przy zmianie wyświetlonej wartości.
Na iOS i Androidzie cyfry w podsumowaniu raportu i w podziale według aktywności
korzystają z natywnych animacji Reanimated. Ręczne odświeżenie tego samego raportu
animuje zmienione wartości po otrzymaniu odpowiedzi.
Dostępność nightly/beta/stable według [release.md](release.md).

## Statystyki aktywności

Widok pokazuje sumy dla ostatnich 365 dni kalendarzowych UTC. W webie i
Desktopie wybór metryki zmienia kalendarz, a wybór dnia pokazuje jego
wartości. Aktywny dzień zawiera co najmniej jeden utworzony wątek, rozpoczętą
turę lub wiadomość. Najdłuższa seria obejmuje kolejne aktywne dni w widocznym
okresie.

| Metryka | Sposób liczenia |
|---|---|
| Threads | Utworzone wątki, w tym wątki boczne i forki. |
| Agent profiles | Różne pary dostawcy i profilu, które rozpoczęły turę w wybranym dniu lub w całym okresie. Domyślne wykonanie jest jednym profilem dla każdego dostawcy. |
| Subagents | Wątki boczne uruchomione przez innego agenta, również na jego zlecenie na połączonym komputerze. Są też w liczniku **Threads**. |
| Turns | Tury wątków, które faktycznie wystartowały. |
| Messages | Główne wiadomości użytkownika i agenta zapisane w transkrypcie tury wątku. Aktualizacja istniejącej wiadomości nie zwiększa licznika. |

`GetOwnerActivity` i `GET /api/owner-activity` zwracają wyłącznie statystyki
właściciela na bieżącym gatewayu. Obejmują wszystkie jego workery. Inne gatewaye
połączonych komputerów mają własne liczniki. Rozmowy botów, natywne narzędzia
subagentów dostawcy, import historii i kopie transkryptów pozostają poza raportem.
Po przeniesieniu wątku kolejne zdarzenia zapisuje gateway wykonujący pracę.
Konsolidacja wybranych zasobów zachowuje agregaty właściciela w kopii źródłowej.

Zapis agregatu dziennego i zbioru profili odbywa się w tej samej transakcji co
utworzenie wątku, pierwszy start tury albo zapis nowej wiadomości. Wiersze
agregatów należą do właściciela i nie odwołują się do wątków ani treści. Usunięcie
lub cofnięcie historii nie odejmuje zapisanej aktywności. Migracja SQLite do
wersji 7 jednorazowo uzupełnia statystyki z dostępnych lokalnie rekordów.
Wcześniejsza wyczyszczona historia nie jest dostępna do rekonstrukcji.

W webie i Desktopie **Share activity** pokazuje podgląd karty z logotypem Canopy,
zakresem dat, sumami, wybranym kalendarzem i długością serii. Wybór układu zmienia wymiary PNG
i rozmieszczenie danych: poziomy 1200 × 628, kwadratowy 1080 × 1080 lub pionowy
1080 × 1350 z kalendarzem podzielonym na dwa pasy. Styl można ustawić niezależnie
od układu. Dostępne są Canopy, Paper, Midnight i **Match appearance**, który
korzysta z aktywnego jasnego lub ciemnego motywu oraz jego własnych kolorów.
Gradient tła wynika z wybranej palety.
Karta powstaje w kliencie i zawiera wyłącznie dane zbiorcze. Użytkownik może
zapisać PNG. Jeśli przeglądarka obsługuje odpowiednią funkcję, może także
skopiować obraz do schowka lub wysłać go przez systemowe menu udostępniania.

## Co mierzymy w raporcie Usage

Statystyki opisują zaobserwowane zużycie inferencji: wątki, konsultacje doradcy, ukryte tury botów
oraz pomocnicze generowanie tytułów i nazw gałęzi. Nie są limitem konta
providera ani rozmiarem kontekstu. Liczniki konta pozostają osobnym mechanizmem
`ProviderUsageReport` / `provider_usage`; `ContextUsage` opisuje wyłącznie
bieżący kontekst sesji.

Tury botów obejmują rozmowy prywatne i zewnętrzne oraz uruchomienia rutyn.
Praca zlecona przez bota zwykłemu wątkowi jest zużyciem wątku. **Other generation**
obejmuje komendy pomocnicze `GenerateText`, a **Unattributed** zachowuje
zaobserwowane zużycie bez wiarygodnego przypisania.

`Usage.scope = TURN` oznacza narastający licznik jednego modelu w jednej turze
platformy. Adapter odejmuje odziedziczoną historię sesji przed publikacją.
Raport bez jawnego zakresu nie trafia do agregatów. Ten sam licznik może pojawić
się w wielu `usageUpdated` i `turnFinished`: gateway dodaje wyłącznie przyrosty,
zachowując watermark osobno dla każdej pary tura/model. Spóźniona korekta starszej
tury pozostaje ważna także po rozpoczęciu następnej. Przerwanie albo błąd nie
usuwa zużycia już zgłoszonego przez harness.

- `input_tokens` zawiera odczyt i zapis cache; `cached_input_tokens` oraz
  `cache_write_input_tokens` są jego podzbiorami.
- `output_tokens` zawiera `reasoning_output_tokens`; reasoning nie jest dodatkowym
  zużyciem ponad output.
- `reported_cost_usd` jest opcjonalną kwotą USD rzeczywiście zgłoszoną przez
  providera. Jawne zero jest znanym kosztem; brak pola oznacza nieznany koszt.
  Starsze nieopcjonalne `cost_usd` nie dowodzi znajomości ceny i nie zasila agregatów.
- `estimated_cost_usd` jest osobnym, opcjonalnym szacunkiem wartości tokenów
  według cen API. Worker wycenia odpowiedzi Codexa według cennika OpenAI,
  sumy promptów Groka według podstawowych stawek API xAI, a sumy promptów
  Antigravity według podstawowych stawek API Google lub Anthropic z models.dev.
  Brak modelu w cenniku, poprawnych tokenów lub odpowiedniej stawki oznacza
  nieznany szacunek. Kwota opisuje wartość tokenów, niezależnie od rozliczeń konta.
  Jawne zero jest znane. `pricing_version` zachowuje zwarty opis pochodzenia cen
  użytych w liczniku (źródło, data, hash i tier), bez osobnego rekordu SQL odpowiedzi.
- Model pochodzi z raportu harnessu; jeśli raport go nie podaje, gateway zachowuje
  wybrany model tury. Pusty model pozostaje nieznany. Osobne raporty różnych modeli
  nie zastępują siebie.

Claude rozdziela liczniki per model i uwzględnia jawne raporty wywołań pomocniczych.
Stan sesji i jej odziedziczone koszty nie są nowym zużyciem. Codex rozlicza
raporty odpowiedzi z deduplikacją identyfikatora i bezpieczne różnice liczników.
Codex `usageMetadata.amount` jest kwotą USD jednej odpowiedzi; adapter sumuje
ją per tura/model z deduplikacją ID odpowiedzi. Jawne zero jest znaną ceną,
a brak lub niepoprawna kwota pozostają nieznane. Wycena jest kompletna dopiero,
gdy obejmuje wszystkie zaobserwowane tokeny i odpowiedzi danego licznika.
Grok i Antigravity rozliczają jawne metadane zakończenia promptu. Sumy ACP mogą
obejmować kilka wywołań, więc szacunek stosuje stawki podstawowe do tokenów
wejścia, cache i wyjścia. Dopłaty za długi kontekst,
region i osobno rozliczane narzędzia są poza tym szacunkiem. Szczegóły
źródeł i granic opisują adaptery.

Rekoncyliacja po awarii odtwarza dostępne pomiary per model niezależnie od tego,
czy harness zdążył zapisać koniec tury. Claude odtwarza raporty wiadomości
asystenta z deduplikacją ID. Codex nie przypisuje bezmodelowych `token_count`
do wybranego modelu: po reroutingu mogłoby to ponownie rozliczyć zużycie
już zapisane pod rzeczywistym modelem. Bez dowodu modelu obsługującego wywołanie
takie zużycie pozostaje poza agregatami. Brak raportu nie oznacza zera.

Worker zapisuje lokalnie cenniki OpenAI, xAI, Google i Anthropic z models.dev
i współdzieli pobrania w toku. Przy pierwszym użyciu modelu sprawdza jego
stawkę. Przy kolejnym użyciu ponawia sprawdzenie, jeśli od udanego pobrania
minęła doba lub od odpowiedzi HTTP 404 minęła godzina. Dodanie modelu do
katalogu w obsługiwanym formacie nie wymaga aktualizacji Canopy.
Nowe stawki dotyczą kolejnych odpowiedzi. Worker zachowuje wcześniejsze
wyceny i nie przelicza historii.
Gateway nie pobiera cenników i przechowuje wynik obliczenia workera. Koszt zgłoszony
i szacunek mają niezależne pokrycie; późniejszy raport jednego nie usuwa drugiego.

## Czas i koszt w porównaniu odpowiedzi

W [porównaniu odpowiedzi](threads.md#porównywanie-odpowiedzi) **Turn duration**
mierzy czas od rozpoczęcia do zakończenia wybranej tury, w tym oczekiwanie.
Brak którejkolwiek daty lub koniec wcześniejszy niż początek daje **Unknown**.
Jednakowe daty dają zero.

**Cost in final report (USD)** pokazuje kwotę z pola `usage` tury, tylko dla
`Usage.scope = TURN`. Dotyczy licznika modelu w tym raporcie. Suma w **Usage**
może obejmować też inne modele i konsultacje doradcy. Pierwszeństwo ma kwota
`reported_cost_usd` (**reported**), następnie `estimated_cost_usd` (**estimated**).
Jawne zero w każdym z tych pól pozostaje zerem. Gdy brakuje obu kwot lub
wiarygodnego zakresu, widok pokazuje **Unknown**, także dla starego `cost_usd`.

## Żądana szybkość wykonania

`Usage.requested_service_tier` opisuje **żądany tryb wykonania**, nie dowód
rzeczywistego tieru naliczonego przez providera. `default` oznacza Standard,
`fast` — Fast, `ultrafast` — Ultrafast; inne natywne identyfikatory, w tym
`priority`, pozostają osobnymi kluczami. Puste pole oznacza brak informacji.
Nie utożsamiamy `priority` z Fast ani brakującego pola ze Standard.

Nowy worker podaje skutecznie przyjęty wybór wykonania. Gdy go brakuje,
gateway może wykorzystać wyłącznie trwałe `turns.service_tier` albo
`RunBotTurn.service_tier` zapisanej komendy. Bieżące ustawienia wątku/bota
nie opisują wcześniejszej pracy i nie stanowią fallbacku. Pomocnicze generowanie
ma Standard tylko wtedy, gdy nowy raport jawnie podaje `default`.

Pierwsza znana wartość zamraża przypisanie całej tury, również innych jej modeli.
Zmiana ustawień ani sprzeczna późniejsza próbka nie przepisuje wcześniejszego
kosztu. Korekta braku informacji do znanego trybu atomowo przenosi istniejące
sumy i watermarki: zachowuje godzinę, liczbę raportów i całkowite zużycie.
Wyzerowany koszyk poprzedniego trybu pozostaje z nową rewizją, aby zastąpić
jego wcześniejszą kopię u partnera. Tryb nie wchodzi do klucza deduplikacji
watermarku tura/model. Zmiana szybkości w trakcie sterowania kolejkuje nową turę.

## Trwałość i rozmiar danych

Migracja `0164_usage_accounting` tworzy:

| Tabela | Zawartość |
|---|---|
| `usage_state` | Tożsamość źródła, początek pokrycia, czas zapisu i rewizja właściciela. |
| `usage_buckets` | Sumy na godzinę UTC, providera, model, żądaną szybkość i aktywność. Kluczem aktywności bota jest jego trwały identyfikator. |
| `usage_counters` | Mały watermark tury/modelu lub komendy generowania z `pricing_version`; bez tekstów i zdarzeń. |
| `remote_usage_buckets` | Ostatnie zastępowalne agregaty otrzymane bezpośrednio z domu źródłowego. |
| `remote_usage_state` | Kursor, pokrycie, czas synchronizacji i informacja o niepobranych stronach. |

Migracja `0165_usage_estimated_cost` dodaje osobne kwoty i liczniki pokrycia
szacunków oraz kosztu wybranego per licznik. Istniejące zgłoszone USD pozostają
bez zmian. Dla starych koszyków z częściową ceną koszt wybrany obejmuje tylko
kompletne zachowane watermarki; po usunięciu watermarków nie można rozdzielić
historycznych częściowych kwot, więc pozostały wkład jest nieznany. Koszyk ze
wszystkimi zgłoszonymi cenami kompletnymi zachowuje całą kwotę jako wybraną.
Migracja nadaje koszykom nowe rewizje dla odbiorców już zsynchronizowanych.
Nie odtwarza historycznych szacunków z obecnego cennika.

Migracja `0172_usage_activity` rozdziela już rozliczone zużycie według zachowanych
watermarków. Reszta wcześniejszych agregatów pozostaje jako **Unattributed**.
Etykieta bota korzysta z bieżącej nazwy na źródłowym komputerze lub ostatniej
zapisanej nazwy po usunięciu rekordu. Zmiana nazwy ani usunięcie bota nie zmienia
identyfikatora lub sum. Przy przeniesieniu bota pomiędzy komputerami wcześniejsze
agregaty nadal pochodzą z domu rozliczenia, a widok łączy je według identyfikatora bota.

Podział **Worker** pokazuje, gdzie wykonano pracę. Obejmuje workery samodzielne
i workery desktopów korzystających ze zdalnego gatewaya. Kilka workerów może
raportować do jednego gatewaya. O przypisaniu decyduje worker wątku, worker
wykonujący daną turę bota lub adresat komendy generowania. Otwarcie tego samego
wątku na innym urządzeniu zachowuje przypisanie.

Gateway przechowuje identyfikator workera w agregacie godzinowym. Migracja
przypisuje wcześniejsze pomiary na podstawie zachowanych liczników i powiązań
z wykonawcą. Pozostała część trafia do wiersza **Unknown worker** i nadal
wchodzi do sum tokenów i kosztów.

Cała tura/model należy do godziny **pierwszej zaobserwowanej próbki**, również
po spóźnionej korekcie cache, tokenów albo kosztu. Długa tura przekraczająca północ
nie jest arbitralnie dzielona na dni. Dzięki temu cache i reasoning pozostają
podzbiorami w tym samym koszyku także wtedy, gdy harness dostarcza pola w różnym
czasie. Widok dzienny sumuje te koszyki; nie jest rozkładem czasu pracy modelu.

Zapis przyrostu, watermarku, transkryptu i kursora dziennika odbywa się w tej samej
transakcji. ACK wychodzi po commicie. Powtórzenie zdarzenia lub końcowego raportu
nie zwiększa sum. Usunięty wątek nadal może dostarczyć raport istniejącej tury:
gateway zapisuje zużycie i ACK, bez przywracania historii. Oczyszczenie tur usuwa
watermarki przez FK; agregaty pozostają. Archiwizacja, usunięcie rozmowy,
import historii, lustro i przeniesienie jej rekordów same nie tworzą zużycia.

Rewizje koszyków są przydzielane pod transakcyjną blokadą `usage_state`
właściciela. Ich kolejność odpowiada kolejności commitów; eksport po kursorze nie
omija transakcji z wcześniejszą, jeszcze niezatwierdzoną rewizją. Samodzielna
sekwencja PostgreSQL nie dawałaby tej gwarancji. Nie przechowujemy osobnego
zdarzenia księgowego dla każdej próbki ani kopii promptów/transkryptów.

Pomocnicze `GenerateText` pozostaje komendą z nietrwałym oczekiwaniem na wynik.
`CommandResult.consumed_usages` niesie osobne narastające próbki modeli
(zgodnościowe `consumed_usage` służy jako fallback). Gateway deduplikuje otrzymany
wynik po identyfikatorze komendy i modelu, także przy `ok=false`. Jeżeli wynik lub
raport providera nie dotrze przed awarią, nie da się odtworzyć tej inferencji
z samej platformy. Statystyki obejmują wyłącznie zaobserwowane kwoty i tokeny.

## Koszt i pokrycie

`reports` liczy odrębne liczniki tura/model, a nie liczbę aktualizacji live.
`unknown_cost_reports` liczy te, których całe zaobserwowane zużycie nie ma znanego
kosztu. Późniejsza pełna cena zmniejsza licznik niewiadomych. Nowy większy raport
bez ceny może ponownie oznaczyć licznik jako nieznany, zachowując wcześniej
zaobserwowane USD. Mniejsza spóźniona próbka z ceną nie oznacza większego zużycia
jako w pełni wycenione. Kwota jest więc sumą **zgłoszonych kosztów**, a przy
nieznanych raportach stanowi częściową obserwację. Nie jest rachunkiem providera.

`estimated_cost_usd` i `unknown_estimated_cost_reports` działają niezależnie,
na tych samych zasadach kompletności. Niepoprawne kwoty (NaN, infinity, wartości
ujemne) są nieznane, a nie zerowe. Wzrost tokenów bez kompletnej ceny zachowuje
wcześniejsze kwoty jako częściowe; mniejsza spóźniona próbka nie naprawia pokrycia
większego licznika. Tokeny pozostają monotoniczne. Późniejsza poprawna pełna cena
może uzupełnić pokrycie bez dodatkowych tokenów.

`effective_cost_usd` wybiera **przed agregacją**, osobno dla każdego licznika:
kompletny koszt zgłoszony, następnie kompletny szacunek, w przeciwnym razie brak
kwoty. `effective_reported_cost_reports`, `effective_estimated_cost_reports`
i `unknown_effective_cost_reports` razem dają `reports`. Kwota wybrana może
zmaleć, np. gdy zgłoszone zero zastąpi szacunek albo wzrost bez ceny unieważni
kompletność. Niezależne sumy kosztów nie są dodawane do siebie: wyceniają to samo
zużycie. Wybór po zsumowaniu providerów lub modeli prowadziłby do nakładania kwot.

Raport Usage pokazuje wybrany koszt w podsumowaniu, na wykresie i w podziałach.
Kwoty są wyświetlane bez dopisku o częściowym pokryciu. Podsumowanie podaje
liczbę raportów bez kompletnego kosztu przy częściowym pokryciu. Brak znanej
kwoty jest widoczny jako `Unknown`. API zwraca też obie niezależne wyceny.

Raport Usage wyświetla liczby tokenów poniżej tysiąca w całości. Większe liczby
zaokrągla do jednego miejsca po przecinku i stosuje skróty `k`, `M`, `B` i `T`
(np. `100k`, `1.2M`, `1.7B`). Sumy i podziały wynikają z dokładnych liczników.

Początek pokrycia jest czasem uruchomienia nowego księgowania dla właściciela,
nie datą najstarszej rozmowy. **Nie odtwarzamy zużycia z dawnych transkryptów**:
dawne JSON-y nie rozróżniały bezpiecznie kosztu zero od braku ceny ani zakresu
sesji od tury. Brak danych sprzed aktywacji nie oznacza zerowego zużycia.
Nieobserwowane wywołania, awaria przed raportem i nieobsługiwany harness także
nie dają podstaw do oszacowania zużycia.

## API i połączone komputery

`GetUsageStats(days, provider, computer_id, requested_service_tier, activity_kind, bot_id)` obsługuje 1, 7, 30 lub 90 dni
kalendarzowych UTC, łącznie z dzisiejszym; zero wybiera 30. Zwraca sumę, dni
(z zerami wewnątrz wybranego okna), podział provider/model oraz źródła i ich
pokrycie. Każdy dzień zawiera również `providers`: sumy tego samego zestawu
koszyków osobno dla providera, do wykresu ze stałymi kolorami źródeł inferencji.
W modalu Usage zmiana dnia kursorem lub klawiaturą zachowuje pozycję wykresu
i przewinięcie modalu. Po zmianie zakresu w web i desktopie wykres zachowuje
wskazaną datę, jeśli mieści się w nowym zakresie. W pozostałych przypadkach
pokazuje ostatni dzień zakresu. Na telefonie dzień można wybrać dotykiem lub strzałkami pod wykresem.
W web i desktopie raport jest pobierany co 10 sekund, gdy modal jest otwarty,
a karta widoczna. Przy zmianie zakresu lub filtra dotychczasowy raport pozostaje
widoczny do czasu otrzymania odpowiedzi dla ostatniego wyboru. Błąd pobrania
nowego zakresu lub filtra wyświetla komunikat z możliwością ponowienia.
Odświeżenie tego samego raportu podmienia wartości po udanym odczycie.
Przy ograniczonym ruchu liczby zmieniają się od razu.
Opcjonalny filtr `requested_service_tier` bez pola wybiera wszystkie tryby,
a jawne `""` wybiera wyłącznie nieznany tryb. `speeds` zwraca ten sam zestaw
sum pogrupowany według żądanej szybkości. Filtr działa przed sumowaniem:
obejmuje sumy, dni i ich providerów, modele oraz źródła lokalne i zdalne.
Dom serwerowy działa bez usług łączenia komputerów.

Pole `workers` zwraca podział po tych samych filtrach, również dla samodzielnego
gatewaya. `sources` opisuje pokrycie rejestracji na gatewayach.
Połączone gatewaye przekazują podział na workery wewnątrz aktywności koszyka.
Jeśli starszy partner przesłał tylko sumę aktywności, jej kwota i tokeny
wchodzą do wiersza **Unknown worker**.

`activity_kind` wybiera `thread`, `advisor`, `bot`, `generation` lub `unattributed`;
pusta wartość wybiera wszystkie. `bot_id` zawęża całą odpowiedź do jednego bota.
Odpowiedź zwraca `activities` i `bots` z tego samego zbioru po filtrach oraz
flagę `has_unattributed_usage` przed zawężeniem do aktywności lub bota. Dzięki
temu modal zachowuje informację o nieprzypisanej części także podczas filtrowania.

Odczyt korzysta wyłącznie z lokalnej bazy: nie czeka na połączenie partnera.
Prywatny `canopy.link.v1.UsageService.GetUsageBuckets` eksportuje ograniczone
strony zastępowalnych koszyków z rewizją, obiema niezależnymi wycenami i kosztami
wybranymi per licznik; nigdy nie zbiera źródeł partnerów. Starszy snapshot bez
nowych pól nie dowodzi zerowego szacunku: odbiorca oznacza szacunki jako nieznane,
a koszt wybrany odtwarza z całej zgłoszonej kwoty tylko przy kompletnym pokryciu.
Przy częściowym pokryciu starego agregatu wybrany koszt pozostaje nieznany.
Odbiorca żąda oddzielnego rozliczenia konsultacji przez `split_advisor_activity`.
Bez tego pola źródło wlicza konsultacje do wątków, zachowując sumy i podział według workera.
Odbiorca wiąże źródło z uwierzytelnionym komputerem i atomowo zapisuje stronę
razem z kursorem oraz `has_more`. Brak łącza zachowuje ostatni zatwierdzony stan.
Usunięcie relacji usuwa jej cache przez FK, bez zmiany lokalnych sum źródła.

Źródło ma status `ready`, `syncing`, `unsupported`, `relay`, `stale` lub `offline`.
Relayed home wymaga bezpośredniego połączenia do synchronizacji statystyk;
starszy partner wymaga obsługi `usage_stats_v1`. `partial` sygnalizuje nieznany
koszt wybrany (brak kompletnego raportu i szacunku), brak pokrycia całego okna
albo niegotowe źródło, także po przerwaniu początkowego pobierania stron.
Wynik jest też częściowy, gdy filtr aktywności lub bota pomija nieprzypisane
zużycie. Zsumowane źródła nie zawierają duplikatów
pochodzących z luster ani pośredników.
