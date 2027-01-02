# Serwer MCP gatewaya

Status (2027-01-02, kod źródłowy). [Wychodzące webhooki](webhooks.md) przekazują wyniki tur,
prośby o interakcję i archiwizacje bez odpytywania gatewaya. Klient z zakresem
`canopy:control` zarządza własnymi subskrypcjami przez `create_webhook`,
`list_webhooks`, `update_webhook`, `delete_webhook` i `test_webhook`.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2027-01-02, kod źródłowy). Gateway rozpoznaje [skróty w wiadomościach z MCP](#wiadomości-z-mcp)
i zapisuje pochodzenie wątków oraz wiadomości.
Dostępność zależy od [wydania](release.md).

Status gałęzi rozwojowej (2026-12-07). W webie i Desktopie ustawienia serwera MCP
są na stronie **Connectors → MCP server** (`/connectors/mcp-server`). Stary adres
`/settings/mcp-server` prowadzi tam.

Status gałęzi rozwojowej (2026-12-05). Gateway z SQLite udostępnia **Settings → MCP server**
w webie i Canopy Desktop. Ustawienie należy do wybranego gatewaya i jest domyślnie
wyłączone. Gateway obsługuje ręcznie skonfigurowane proxy HTTPS lub zarządzany
Tailscale Serve. Pole **Public origin** podpowiada też, jak połączyć się bezpośrednio
z lokalnym nasłuchem podczas testów. Wątki tworzone przez MCP dziedziczą uprawnienia projektu lub konta,
a klient może odczytywać pytania i prośby o zgodę na narzędzia. Dostępność w wydaniach sprawdzisz w GitHub Releases. [Kanały wydań](release.md)

## Podłączenie klienta

1. W **Connectors → MCP server** wybierz **Tailscale Serve** lub **Reverse proxy**.
   Włącz nasłuch i zapisz ustawienia. Klient musi mieć dostęp do zwróconego URL-u.
   Tailscale Serve wymaga dostępu do tailnetu. Klient w chmurze poza tailnetem
   potrzebuje publicznego proxy HTTPS.
2. Skopiuj adres endpointu `https://mcp.example.com/mcp` do klienta
   obsługującego zdalny MCP Streamable HTTP i OAuth Dynamic Client Registration
   dla klienta publicznego. Klient sam pobiera metadane, rejestruje adres powrotu
   i otwiera okno autoryzacji.
3. W Canopy porównaj identyfikator żądania i adres powrotu z oknem autoryzacji.
   Zatwierdź odpowiadające żądanie i wróć do przeglądarki, żeby kontynuować
   połączenie. Nazwę aplikacji podaje sam klient.

Zgoda daje klientowi dostęp do katalogu operacji MCP w projektach właściciela.
Agent może odkryć dostępne projekty, workery i modele, uruchomić wątek z wiadomością,
odczytać jego status i historię, wysłać kolejną wiadomość oraz przerwać trwającą pracę.
Może też zakładać projekty, podpinać workspace’y, rozmawiać z botami i zarządzać
harmonogramami wiadomości w wątkach. Może skonfigurować [webhooki](webhooks.md),
które wysyłają końcowe odpowiedzi i oczekujące pytania na wskazany adres HTTPS.
Aktualny katalog i schematy argumentów podaje `tools/list`. Operacje przechodzą
przez reguły właścicielskiego API Canopy, w tym obowiązujące ustawienia wykonania
i kontrole uprawnień wątków. Otwarcie nowego RPC w API nie rejestruje narzędzia MCP.
Zarządzanie dostępem do gatewaya i jego poświadczeniami pozostaje w API właściciela.

**Authorized apps** pokazuje aktywne zgody. Cofnięcie zgody od razu
unieważnia powiązane tokeny dostępu i odświeżania oraz usuwa webhooki tej zgody. Zadania wcześniej przyjęte
przez gateway zachowują swój stan i można je zatrzymać z ich wątku lub bota.
Wyłączenie serwera zamyka port i zachowuje zgody. Zmiana publicznego originu
unieważnia zgody i oczekujące żądania poprzedniego originu.

## Wiadomości z MCP

W `create_thread.initialMessage` i `send_message.text` działają te same
[skróty co w kompozytorze](ui-api.md#wskazówki-dla-agenta). Na przykład
`orchestrate` w pierwszym wierszu prosi agenta o podział i nadzorowanie pracy,
a `zerg it` o równoległe rozpoczęcie niezależnych zadań. Oba narzędzia
domyślnie rozpoznają skróty. Aby wysłać tekst bez dodatkowej instrukcji,
przekaż `playfulMode: false` w tym wywołaniu. Przełącznik na urządzeniu
właściciela dotyczy wiadomości wysyłanych z tego urządzenia.

**MCP** przy tytule oznacza, że klient utworzył wątek przez `create_thread`,
również gdy pominął pierwszą wiadomość. **Via MCP** przy wiadomości wskazuje
sposób jej wysłania. Dotyczy też kolejki i dopisków do trwającej tury.
Ręczna odpowiedź w wątku MCP nie dostaje tej etykiety, a wiadomość
z `send_message` w zwykłym wątku nie zmienia pochodzenia wątku.

W wynikach narzędzi pole `thread.createdViaMcp` opisuje wątek, a `turn.viaMcp`
i `steer.viaMcp` dotyczą konkretnej wiadomości. Gateway nie uzupełnia
pochodzenia starszych wpisów na podstawie ich treści.

## Uprawnienia i pytania wątku

`create_thread` stosuje domyślne uprawnienia projektu. Jeśli projekt dziedziczy
ustawienia, gateway używa trybu zapisanego na koncie. Przy braku obu ustawień
wybiera **Ask first**. Worker musi obsługiwać **Full access**, aby uruchomić turę
w tym trybie. `list_workers` pokazuje tę możliwość w polu `fullAccess`.
Parametr `workspaceMode` pozwala wybrać bieżący checkout lub nowe worktree
od opcjonalnego `baseRef`. Wynik utworzenia i `get_thread` podają katalog roboczy,
a przy worktree także ścieżkę i gałąź.

`set_thread_permissions` zmienia domyślny tryb kolejnych tur. Klient może
obniżyć uprawnienia, a w samodzielnym wątku właściciela również podnieść je do
poziomu ustawionego dla projektu lub konta. Gateway sprawdza tryb dla danego
dostawcy, workera i profilu sandboxa. `get_thread` pokazuje domyślny tryb wątku,
a `read_thread_history` podaje tryb wykonania rozpoczętej tury.

Kiedy `get_thread` zwróci `hasPendingRequests`, klient odczytuje
`list_thread_interactions` dla tego samego wątku. Wynik zawiera oczekujące
pytania z opcjami odpowiedzi i nazwy narzędzi wymagających zgody. Użytkownik
odpowiada lub zatwierdza operację w Canopy. Kolejne odczyty pokazują aktualny
stan. Pytania i zgody utrwalone na osi czasu można odczytać z ich statusem
na odpowiedniej stronie `read_thread_history`.

## Nasłuch i wdrożenie

Domyślny adres nasłuchu to `127.0.0.1`. Przy pierwszym automatycznym wyborze
system przydziela wolny lokalny port, który gateway zapamiętuje. Jeśli poprzedni
automatyczny port jest zajęty po restarcie, gateway wybiera kolejny wolny port.
Możesz też podać stały port. Port MCP obsługuje MCP, jego discovery i OAuth.

### Tailscale Serve

Wybierz **Tailscale Serve** na gatewayu serwerowym lub w Desktop Local. Gateway
wykrywa CLI Tailscale, połączenie z tailnetem, MagicDNS i certyfikaty HTTPS.
Tailscale kieruje HTTPS do lokalnego nasłuchu MCP na `127.0.0.1`.
Gateway automatycznie wybiera pierwszy wolny port HTTPS od 8448 lub używa
podanego portu. Kopiowany adres zawiera nazwę MagicDNS i publiczny port Serve.

Gateway co 10 sekund sprawdza wpis i odtwarza usunięty wpis na tym samym wolnym
porcie, dopóki nasłuch MCP jest włączony. Jeśli na porcie pojawi się inna trasa,
Canopy pokaże konflikt. Wyłączenie nasłuchu albo zamknięcie gatewaya usuwa
zweryfikowany własny wpis, gdy Tailscale odpowiada. Ponowne uruchomienie
zachowuje publiczny adres i zgody OAuth. Zmiana publicznego adresu unieważnia
zgody dopiero po uruchomieniu Serve pod nowym adresem.

Canopy sprawdza konfigurację tuż przed zmianą i po niej. Polecenia CLI Serve
nie przyjmują warunku powiązanego z wcześniejszym odczytem. Równoczesna ręczna
zmiana tego samego portu może zbiec się z poleceniem Canopy.
Obsługę webu przez Tailscale konfiguruje się osobno. [Tailscale w Canopy](tailscale.md)

### Własne proxy HTTPS

Wybierz **Reverse proxy** i w polu **Public origin** wpisz adres, pod którym
aplikacje łączą się z proxy. Canopy dodaje do niego `/mcp` i pokazuje ten URL jako
**MCP endpoint**. **Listen address** wskazuje lokalny adres i port, na które proxy
przekazuje żądania. Port proxy może się różnić od portu nasłuchu. Adres nasłuchu
możesz wybrać z listy lokalnych interfejsów. Zmienna `CANOPY_MCP_HOST` ustala
domyślny adres nasłuchu na potrzeby wdrożenia.

Przykład Caddy dla gatewaya i proxy na tym samym hoście. W Canopy ustaw origin
`https://mcp.example.com` i wybierz ręcznie port `24446`. Proxy musi zachować nagłówek `Host`
publicznego originu, łącznie z portem, jeśli różni się od domyślnego HTTPS.

```caddyfile
mcp.example.com {
  reverse_proxy 127.0.0.1:24446
}
```

W Compose z proxy na hoście dodaj poniższe ustawienia do własnego
`docker-compose.override.yml` albo do wskazanego przez instalację zestawu
`COMPOSE_FILE`. Następnie odtwórz usługę `gateway` i wybierz w Canopy port zgodny
z mapowaniem. Port po stronie hosta zostaje na loopbacku dla proxy.

```yaml
services:
  gateway:
    environment:
      CANOPY_MCP_HOST: "0.0.0.0"
    ports:
      - "127.0.0.1:24446:24446"
```

Ta sama konfiguracja proxy dotyczy Desktop Local. Komputer z gatewayem
musi być uruchomiony i osiągalny spod skonfigurowanego adresu. W Desktop Remote
ustawienia dotyczą podłączonego serwera. Dostęp do panelu Canopy nadal zabezpiecza
osobna prywatna trasa albo uwierzytelnianie proxy. [Dostęp do panelu](deploy.md#dostęp-do-web-reverse-proxy-i-tailscale)

### Bezpośrednie testy lokalne

Jeśli klient działa na tym samym komputerze co gateway, możesz połączyć go
bezpośrednio z nasłuchem na adresie loopback. Wybierz **Reverse proxy** i ustaw
w **Advanced settings → Local port** opcję **Manual**, np. `24446`. Wpisz
`http://127.0.0.1:24446` w **Public origin**, zapisz ustawienia i skopiuj
**MCP endpoint**. Jeśli pominiesz port w adresie HTTP, klient użyje portu 80.

## Kontrakt

- `/mcp` udostępnia bezstanowy Streamable HTTP i uwierzytelnia każde żądanie.
  Klient może subskrybować zdarzenia wątku albo sprawdzać stan wątku lub bota przez jego identyfikator.
- `/.well-known/oauth-protected-resource/mcp` wskazuje wystawcę.
  `/.well-known/oauth-authorization-server` wskazuje rejestrację, autoryzację,
  wymianę i odwołanie tokenów pod `/mcp/oauth/`.
- OAuth wymaga authorization code z PKCE S256 i zakresu `canopy:control`.
  Zgoda dotyczy konkretnego klienta i zarejestrowanego adresu powrotu. Tokeny
  dotyczą jednego zasobu `<origin>/mcp`. Zgoda w toku i kod autoryzacji mają
  osobne terminy ważności po 10 minut. Token dostępu jest ważny godzinę, a
  użycie tokenu odświeżania zastępuje go nowym i odnawia 30-dniowy okres zgody.
  Powtórne użycie poprzedniego tokenu w jego pierwotnym okresie ważności
  unieważnia zgodę.
  Zgody oraz skróty tokenów są w lokalnej bazie SQLite gatewaya.
