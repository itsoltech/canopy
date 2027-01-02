# Wychodzące webhooki HTTP

Status (2027-01-02, kod źródłowy). Gateway zapisuje subskrypcje i wysyła zdarzenia
wątków. Właściciel zarządza nimi w webie i Desktopie, a zewnętrzna aplikacja przez
[serwer MCP](external-mcp.md). Dostępność w kanałach zależy od [wydania](release.md).

## Konfiguracja w aplikacji

1. Otwórz **Connectors → Webhooks** i wybierz **Add webhook**. Podaj nazwę
   i publiczny adres HTTPS zaufanego odbiorcy. Wybierz zdarzenia i ogranicz
   filtry do potrzebnych wątków. Bez filtrów odbiorca może dostać treść
   odpowiedzi ze wszystkich dostępnych wątków tego gatewaya.
2. Wybierz sposób uwierzytelniania. Jeśli odbiorca wymaga stałego klucza
   nadawcy, wybierz **Bearer** i wprowadź jego wartość. Dla podpisów HMAC
   możesz podać uzgodniony sekret lub pozostawić pole puste. Skopiuj
   wygenerowany sekret od razu po zapisie i skonfiguruj go u odbiorcy.
3. **Test** wysyła jedno żądanie bez danych wątku. Wiersz pokazuje kod HTTP
   i czas odpowiedzi. **View deliveries** otwiera historię ostatnich dostaw.
   Przełącznik w wierszu wstrzymuje lub wznawia wysyłkę. Menu wiersza zawiera
   **Edit webhook**, **Rotate secret** i **Delete webhook**. Po zmianie sekretu
   ustaw go też u odbiorcy. Poprzedni przestaje działać od razu.

Pełny URL może zawierać prywatny klucz w ścieżce lub zapytaniu. Gateway szyfruje
go i sekret kluczem instalacji. Lista zawiera tylko `urlOrigin` (protokół, host
i ewentualny port). Przy edycji pozostaw pole nowego adresu puste, aby zachować URL.
Przy zmianie adresu w trybie Bearer podaj token dla nowego odbiorcy.

Subskrypcje utworzone w aplikacji działają niezależnie od nasłuchu MCP.
Właściciel może też edytować i usuwać subskrypcje aplikacji MCP. Te pozostają
związane z konkretną zgodą OAuth. Wyłączenie serwera MCP zatrzymuje ich wysyłkę
i czyści kolejkę. Po wygaśnięciu zgody gateway nie wysyła kolejnych żądań.
Odwołanie zgody lub zmiana publicznego originu MCP usuwa powiązane subskrypcje.
Webhook obejmuje wątki zapisane na tym gatewayu.

## Narzędzia MCP

Wymagany jest zakres `canopy:control`. Klient widzi i zmienia wyłącznie
subskrypcje utworzone w ramach swojej zgody. Nazwy pól i dostępne wartości
zwraca również `tools/list`.

| Narzędzie | Argumenty i wynik |
|---|---|
| `create_webhook` | Wymaga `name`, `url` i niepustej tablicy `events`. Zwraca `webhook` z identyfikatorem `id`. Jeśli gateway wygenerował klucz, zwraca też jednorazowo `secret`. |
| `list_webhooks` | Wyślij `{}`. Tablica `webhooks` zawiera ustawienia, źródło i ostatni wynik `recentDelivery` lub `null`. |
| `update_webhook` | Podaj `webhookId` oraz zmieniane pola. `events` i `filters` zastępują odpowiednie wartości. `filters: {}` usuwa filtry, `expiresAt: null` usuwa termin. Zmiana trybu na HMAC lub Bearer bez podania klucza generuje nowy. |
| `delete_webhook` | Podaj `webhookId`. Usuwa subskrypcję, kolejkę i historię. Zwraca `{"ok":true}`. |
| `test_webhook` | Podaj `webhookId`. Jedna próba `webhook.test` zwraca m.in. `statusCode`, `latencyMs` i `error`. Można sprawdzić wyłączoną subskrypcję przed jej włączeniem, o ile nie wygasła i zgoda jest aktywna. |

Przykładowe argumenty `create_webhook` dla głównych wątków utworzonych przez MCP
w jednym projekcie

```json
{
  "name": "Wynik zadania",
  "url": "https://receiver.example.com/canopy",
  "events": ["turn.completed", "turn.failed", "turn.interrupted", "interaction.created", "thread.archived"],
  "filters": {
    "projectIds": ["0d174c46-9e90-448a-8ff1-3113a5470199"],
    "createdByMcp": true,
    "onlyMainThreads": true,
    "providers": ["codex", "grok"]
  },
  "authType": "hmac_sha256",
  "signatureHeader": "X-Canopy-Signature",
  "oneShot": true
}
```

Każdy podany filtr musi pasować. W obrębie jednej tablicy wystarczy jedna zgodna
wartość. `projectIds` i `threadIds` przyjmują po 1–64 identyfikatory UUID.
`providers` przyjmuje nazwy `codex`, `claude`, `grok`, `antigravity`, `acp`,
`openai` i `anthropic`. `onlyMainThreads: true` wyklucza wątki boczne.
`createdByMcp` dotyczy utworzenia wątku, również przy rezerwacji worktree.
Kolejna wiadomość przez MCP nie zmienia źródła. Gateway korzysta
z [oznaczenia `thread.createdViaMcp`](external-mcp.md#wiadomości-z-mcp), również
przy przekazaniu żądania na połączony komputer. Wartość `false` wybiera
pozostałe wątki, w tym starsze wątki bez informacji o utworzeniu przez MCP. Pominięcie pola obejmuje oba źródła.

Domyślnie `enabled` jest włączone, a `oneShot` wyłączone. `expiresAt` to czas
RFC 3339 ze strefą. Dla `oneShot: true` pierwsza udana dostawa zakończenia
tury (także błędu lub przerwania) albo archiwizacji wyłącza subskrypcję.
Pytania, prośby o zgodę i testy jej nie wyłączają.

## Odbiór i sprawdzanie podpisu

Gateway wysyła `POST` z `Content-Type: application/json`. W domyślnym trybie
`hmac_sha256` nagłówek `X-Canopy-Signature` lub własny `signatureHeader`
ma postać `t=<sekundy Unix>,v1=<podpis hex>`. Podpis to HMAC-SHA256 z kluczem
`secret` zapisanym jako tekst UTF-8. Dane wejściowe składają się z dziesiętnego
`t`, kropki i dokładnych bajtów ciała. Sprawdź podpis przed parsowaniem JSON.
Przykład w Node.js z pięciominutowym oknem na różnicę zegarów

```js
import { createHmac, timingSafeEqual } from "node:crypto";

function verify(header, rawBody, secret) {
  const match = /^t=(\d+),v1=([a-f0-9]{64})$/.exec(header);
  if (!match || Math.abs(Date.now() / 1000 - Number(match[1])) > 300) return false;
  const expected = createHmac("sha256", secret).update(match[1] + ".").update(rawBody).digest();
  return timingSafeEqual(expected, Buffer.from(match[2], "hex"));
}
```

Tryb `bearer` wysyła `Authorization: Bearer <secret>`. Tryb `none` nie uwierzytelnia
nadawcy. Adres musi prowadzić do publicznego HTTPS. Gateway sprawdza wszystkie
odpowiedzi DNS przy zapisie i przy każdej próbie, łączy się ze sprawdzonym IP,
weryfikuje certyfikat dla pierwotnego hosta i nie podąża za przekierowaniami.
Włączenie Tailscale Serve dla przychodzącego MCP nie zezwala na wysyłkę do sieci prywatnej.

## Treść i dostawa

- `id` to UUID dostawy. `event` określa zdarzenie, a `timestamp` czas zdarzenia w UTC.
- `thread` zawiera `id`, `projectId`, `title`, `status`, `provider`, `model`, `cwd`,
  `workerId`, `workspaceId` i `hasPendingRequests`. Jeśli zdarzenie ma turę,
  `turn` zawiera `id`, `ordinal`, `status`, `trigger`, `startedAt` i `completedAt`.
- `finalMessage` zawiera końcową odpowiedź asystenta z danej tury, przy archiwizacji
  ostatnią dostępną odpowiedź, a przy braku odpowiedzi pusty tekst. Po przekroczeniu
  32 KiB UTF-8 gateway kończy tekst na granicy znaku i dodaje `finalMessageTruncated: true`.
- `pendingInteractions` to lista oczekujących próśb z `id`, `kind`, `status`,
  `summary`, `options` oraz odpowiednio `prompt`, `questions` lub `fields`.
  `interaction.created` wskazuje także `interactionId` i `interaction` ze stanem prośby,
  nawet jeśli odpowiedź dotarła przed przygotowaniem powiadomienia. Zgody i odpowiedzi
  nadal obsługuje Canopy. Test ma `thread: null` i pustą listę.
- Gateway pomija odpowiedzi na pytania, surowe argumenty narzędzi i prywatne pola
  formularzy oraz maskuje rozpoznane poświadczenia. Tekst wątku może zawierać
  wrażliwe dane wpisane bez oznaczeń. Wybierz zaufanego odbiorcę, ogranicz zakres
  i traktuj tekst od agentów jako dane zewnętrzne.

W jednej transakcji ze zmianą stanu SQLite zapisuje pozycję kolejki dla każdego
pasującego webhooka. Przed wysyłką ponownie sprawdza uprawnienia i filtry.
Przy archiwizacji uwzględnia odpowiedzi tylko do chwili archiwizacji, nawet po
przywróceniu wątku. Po zatwierdzeniu gateway buduje treść z bieżącego stanu
i zapisuje ją w postaci zaszyfrowanej na czas dostawy. Jednocześnie obsługuje do
czterech subskrypcji, kolejno w obrębie każdej z nich. Próba trwa do 10 sekund.
Po błędzie sieci lub HTTP 5xx gateway ponawia po 1 i 2 sekundach. Odpowiedź 2xx
oznacza sukces. Kodów 3xx i 4xx nie ponawia. Po restarcie wznawia kolejkę.
Każda próba dotyczy tego samego `id` i ciała, z podpisem obliczonym na nowo.
Odbiorca powinien usuwać duplikaty według `id`. Utrata potwierdzenia po odbiorze
może spowodować ponowną dostawę również przy `oneShot`.

Limit wynosi 64 subskrypcje na właściciela, 128 oczekujących dostaw i 50 ostatnich
wyników na subskrypcję. Przy pełnej kolejce nowe zdarzenie otrzymuje wynik
`Queue full`. Historia zachowuje kod HTTP, liczbę prób, czas ostatniej próby
w milisekundach i krótką informację o błędzie. Nie zapisuje treści odpowiedzi HTTP.
Zmiana adresu, uwierzytelniania, filtrów, zdarzeń lub terminu oraz wyłączenie
webhooka anulują oczekujące dostawy.
