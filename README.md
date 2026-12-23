# Jeżykk - Draft manager (userscript)

Skrypt użytkownika dla przeglądarek (Tampermonkey / Violentmonkey etc.), który łączy stronę [geocaching.com/account/drafts](https://www.geocaching.com/account/drafts) z aplikacją webową **[Jeżykk - Draft manager](https://draft.geopyra.pl)** i usprawnia publikację draftów logów.

---

## Możliwości skryptu

- **Dwukierunkowa synchronizacja z Jeżykk** - przekazywanie wszystkich draftów z `geocaching.com/account/drafts` do edytora jednym kliknięciem (*Edytuj w Jeżykk*) oraz automatyczne wgrywanie gotowej paczki z powrotem na stronę draftów.
- **Automatyczne przewijanie listy draftów** - wczytywanie całej listy draftów na stronie przed wysłaniem lub publikacją.
- **Kolejka publikacji logów** - przechodzenie po kolei przez wszystkie drafty z losowymi przerwami między krokami, automatyczne dodawanie zdjęć z podpisami oraz przyznawanie punktów ulubionych (**FP**).
- **Lokalne pobieranie metadanych skrzynek (od v3.4.0)** - pobieranie nazw, typów, D/T, rozmiarów, autorów, krótkich opisów i liczby **FP** bezpośrednio z przeglądarki użytkownika (bez pośrednictwa serwera aplikacji):
  - domyślnie w **trybie anonimowym** (bez wysyłania ciasteczek sesji konta - wyłącznie publiczne dane),
  - opcjonalnie w **trybie sesji przeglądarki** (wyłączony domyślnie, do włączenia w Ustawieniach aplikacji Jeżykk) - pozwala odczytać dane skrzynek widocznych dla zalogowanego konta (w tym skrzynek Premium, jeśli użytkownik posiada aktywne członkostwo Premium).
- **Wygodne usuwanie draftów** - szybki przycisk wywołujący natywne usuwanie wszystkich draftów na stronie.

---

## Jak zainstalować

### Krok 1: Zainstaluj rozszerzenie do skryptów użytkownika (jednorazowo)
Dodaj do swojej przeglądarki menedżer skryptów, np.:
- [Tampermonkey](https://www.tampermonkey.net)
- [Violentmonkey](https://violentmonkey.github.io/get-it/)

> **Wskazówka dla przeglądarek Chromium (Chrome, Edge, Brave, Opera):** w ustawieniach rozszerzeń upewnij się, że włączona jest obsługa skryptów użytkownika (*Zezwalaj na skrypty użytkownika* / tryb deweloperski w zależności od wersji przeglądarki).

### Krok 2: Zainstaluj skrypt
Kliknij link poniżej - menedżer skryptów otworzy ekran instalacji:

**[Zainstaluj Jeżykk - Draft manager.user.js](https://github.com/sernikk-gc/GC-scripts/raw/refs/heads/main/Je%C5%BCykk%20-%20Draft%20manager.user.js)**

Po potwierdzeniu instalacji odśwież otwarte karty **Jeżykk** oraz **Geocaching.com**.

### Aktualizacja skryptu
Skrypt ma skonfigurowane adresy `@updateURL` i `@downloadURL`, więc menedżer skryptów może aktualizować go automatycznie lub ręcznie po kliknięciu *Sprawdź aktualizacje* (albo ponownym otwarciu powyższego linku instalacyjnego).

---

## Prywatność i uprawnienia

- Wszystkie dane (drafty, zdjęcia, punkty FP, ustawienia) są przechowywane **wyłącznie lokalnie w Twojej przeglądarce** (pamięć rozszerzenia, `localStorage` i `IndexedDB`) - nic nie jest wysyłane na żaden zewnętrzny serwer poza samym Geocaching.com.
- Skrypt wymaga uprawnienia `GM_xmlhttpRequest` (`@connect www.geocaching.com`, `geocaching.com`, `coord.info`) wyłącznie do opcjonalnego pobierania metadanych skrzynek na żądanie użytkownika w aplikacji Jeżykk.
- Reguły `@match` obejmują stronę aplikacji Jeżykk oraz strony Geocaching.com związane z draftami i publikacją logów (`/account/drafts*`, `/live/geocache/*`, `/geocache/*`, `/live/log/*`, `/seek/log.aspx*`). Poza aktywną kolejką publikacji skrypt nie modyfikuje zwykłych stron skrzynek ani logów.

---

## Ryzyko i odpowiedzialność użytkownika

- **Brak powiązania z Geocaching.com:** Projekt **Jeżykk - Draft manager** oraz ten skrypt są darmowymi, niekomercyjnymi narzędziami społecznościowymi i **nie są powiązane, wspierane ani zatwierdzone przez Geocaching.com ani Groundspeak, Inc.**
- **Używanie na własną odpowiedzialność:** Automatyzacja publikacji logów oraz automatyczne pobieranie stron skrzynek mogą podlegać ograniczeniom wynikającym z regulaminu serwisu Geocaching.com (Terms of Use). Korzystasz ze skryptu **wyłącznie na własną odpowiedzialność**.
- **Tryb sesji przeglądarki (opcjonalny):**
  - Domyślnie pobieranie metadanych skrzynek działa anonimowo (bez ciasteczek Twojego konta).
  - Włączenie opcji pobierania z użyciem własnej sesji wiąże zapytania o strony skrzynek z Twoim kontem Geocaching.com. Nie obchodzi to żadnych ograniczeń konta (skrypt widzi dokładnie to, co Twoje konto w przeglądarce), ale przy dużych paczkach zwiększa ryzyko trafienia na limity przypisane bezpośrednio do konta.
  - Bezpieczną alternatywą całkowicie offline dla metadanych skrzynek jest wczytanie pliku **GPX** (np. Pocket Query lub eksport z c:geo) bezpośrednio w aplikacji Jeżykk.
- **Weryfikacja przed publikacją:** Zawsze sprawdzaj treść logów, daty oraz wybrane punkty FP przed uruchomieniem kolejki publikacji.

---

## Licencja / kontakt

Narzędzie społecznościowe udostępniane bez gwarancji („as is”). Jeśli napotkasz błąd po zmianach na Geocaching.com, zgłoś go w zakładce **Issues** w tym repozytorium.
