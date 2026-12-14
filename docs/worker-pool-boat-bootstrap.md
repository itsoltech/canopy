# Automatyczna instalacja workera w Boat

**Stan kodu źródłowego na 2026-12-14.** W [kreatorze puli](worker-pools.md) gateway może przygotować własną maszynę bazową i tworzyć z niej kopie przez `fork`. Ten tryb działa bez uprawnienia do zapisywania nazwanych migawek. Dostępność w nightly, beta i stable sprawdź w [wydaniach](release.md).

## Wymagania

- Wybierz rozmiar i czas pracy dostępne na Twoim koncie Boat. Dla konta próbnego sprawdź zwłaszcza limit czasu, liczbę maszyn działających równocześnie i liczbę uruchomień. Pierwsze zlecenie, także **Test worker** lub utworzenie rezerwy, wymaga dwóch uruchomień. Przygotowanie bazy zużywa część czasu pierwszego workera. Sprawdź [cennik Boat](https://docs.boat.dev/pricing) przed testem. Dodatkowe uruchomienia mogą kosztować więcej niż oszacowanie w Canopy. Gateway nie zmienia planu ani ustawień rozliczeń.
- Użyj [klucza Boat](https://docs.boat.dev/api-keys/scopes) z dostępem do limitów konta, tworzenia i odczytu prywatnych maszyn, wykonywania poleceń jako `root`, zatrzymywania, tworzenia kopii, wznawiania, usuwania i odczytu stanu usuwania. Klucz wprowadź w kreatorze. Gateway przekazuje go w nagłówku żądania do API Boat. Skrypt instalacji go nie otrzymuje.
- Gateway potrzebuje dostępu HTTPS do API Boat, `api.github.com`, `github.com` i serwerów plików GitHub Releases. Maszyna w Boat pobiera binarkę z GitHub Releases. Do uzupełnienia brakujących narzędzi może potrzebować też repozytoriów Ubuntu i `registry.npmjs.org`. Kopie bazy muszą mieć dostęp do [adresu gRPC gatewaya z TLS](worker-config.md).
- Instalator zakłada [standardowy obraz Boat](https://docs.boat.dev/machines/tools) z Ubuntu na x86-64, systemd i bez istniejącego konta `canopy`. Do własnych narzędzi, zależności projektu lub skryptu `canopy-setup` wybierz [własną zapisaną migawkę](worker-pool-drivers.md#boat). Szablony z pliku operatora korzystają z zapisanych migawek.

## Weryfikacja wydania

Wydany gateway wybiera `canopy-worker-linux-x64` z własnego wydania w repozytorium `itsoltech/canopy`. **Check connection** odczytuje metadane bez uruchamiania maszyny. Gateway sprawdza dokładny tag, adres pliku, rozmiar i skrót SHA-256 zwrócony przez API GitHuba. Porównuje je z manifestem wydania i weryfikuje zgodność protokołów WorkerLink i aktualizacji. Nie przechodzi do innej wersji w razie błędu.

Gdy updater ma przypięte klucze wydawcy, gateway wymaga dodatkowo [podpisu Ed25519 manifestu](release.md#podpis-wydawcy). Bez takich kluczy źródłem zaufania jest GitHub przez HTTPS. Operator może dodatkowo przypiąć SHA-256 binarki. Brak pliku, niezgodność skrótu lub błąd wymaganego podpisu przerywa przygotowanie.

### Gateway uruchomiony ze źródeł

W kompilacji deweloperskiej, np. `0.0.0-dev`, ustaw w środowisku **procesu gatewaya** obie zmienne i uruchom go ponownie.

| Zmienna | Wartość |
|---|---|
| `CANOPY_BOAT_WORKER_VERSION` | Numer zgodnego, opublikowanego wydania bez początkowego `v`. Obsługiwane są wersje `X.Y.Z`, `X.Y.Z-beta.N` i `X.Y.Z-nightly.N`. |
| `CANOPY_BOAT_WORKER_SHA256` | 64 cyfry szesnastkowe SHA-256 pliku `canopy-worker-linux-x64`, bez przedrostka `sha256:`. Potwierdź skrót niezależnie u wydawcy. |

Przypięcie skrótu uzupełnia wszystkie kontrole wydania. W wydanym gatewayu zmienna wersji nie może wskazywać innego wydania. Po aktualizacji sprawdź przypięty skrót przed utworzeniem nowej bazy.

## Co trafia do bazy

Gateway uruchamia na prywatnej maszynie ustalony skrypt z limitem 240 sekund. Skrypt sprawdza SHA-256 pobranego pliku przed instalacją w `/usr/local/bin/canopy-worker`. Tworzy konto `canopy` i prywatny katalog `/workspace`. Jako `canopy` sprawdza wersję binarki, działanie Gita i wybranego CLI. Zwykle wystarczają narzędzia z obrazu Boat. W razie potrzeby instalator uzupełnia pakiety systemowe przez APT, a CLI instaluje przez npm w `/home/canopy/.local` jako `canopy`. Korzysta z bieżącej wersji `@openai/codex` albo `@anthropic-ai/claude-code`.

W bazie [usługa systemd](../deploy/worker-pools/canopy-worker.service) pozostaje wyłączona. Gateway zatrzymuje maszynę przed rejestracją. Dopiero kopia otrzymuje jednorazowe zaproszenie i po połączeniu [konfigurację profilu](worker-pool-isolation.md). Nie uruchamiaj ani nie modyfikuj bazy poza Canopy. Boat tworzy kopie z [ostatniego zapisu dysku](https://docs.boat.dev/snapshots/whats-saved), więc zmiany w bazie mogą trafić do kolejnych workerów.
