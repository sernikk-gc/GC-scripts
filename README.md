# Jeżykk - Draft manager (skrypt do przeglądarki)

Skrypt łączy stronę [Draftów na Geocaching.com](https://www.geocaching.com/account/drafts) z darmową aplikacją **[Jeżykk - Draft manager](https://draft.geopyra.pl)**. Dzięki niemu przeniesiesz drafty do edytora jednym kliknięciem, a po edycji wrzucisz je z powrotem i opublikujesz całą kolejkę razem ze zdjęciami i punktami ulubionymi (**FP**).

---

## Jak zainstalować (2 kroki)

### 1. Zainstaluj rozszerzenie do skryptów (raz)
Dodaj do przeglądarki dodatek obsługujący skrypty użytkownika, np.:
- [Tampermonkey](https://www.tampermonkey.net/) (Chrome, Edge, Firefox, Safari)
- [Violentmonkey](https://violentmonkey.github.io/get-it/) (Chrome, Edge, Firefox)

> **Chrome / Edge / Brave / Opera:** wejdź w *Rozszerzenia* i upewnij się, że masz włączoną opcję **Zezwalaj na skrypty użytkownika** (lub *Tryb dewelopera* w starszych wersjach przeglądarki).

### 2. Zainstaluj skrypt
Kliknij link poniżej — dodatek sam otworzy ekran instalacji i poprosi o potwierdzenie:

👉 **[Zainstaluj Jeżykk - Draft manager](https://github.com/sernikk-gc/GC-scripts/raw/refs/heads/main/Je%C5%BCykk%20-%20Draft%20manager.user.js)**

Po instalacji odśwież otwarte karty **Geocaching.com** oraz **Jeżykk**. Skrypt aktualizuje się automatycznie (w razie potrzeby możesz też wymusić aktualizację w ustawieniach dodatku albo kliknąć link powyżej ponownie).

---

## Co daje skrypt

- **Przekazywanie draftów do Jeżykk** — przycisk **Edytuj w Jeżykk** na stronie draftów sam przewija całą listę i otwiera wpisy w edytorze. W menu obok przycisku (ikona koła zębatego) wybierzesz, ile treści przekazać:
  - *Bez treści (Blank)* — tylko kody GC, daty, godziny i typy logów,
  - *Skrócona treść (Short)* — szybki podgląd z listy,
  - *Pełna treść (Full)* — dociąga w tle pełne teksty dłuższych draftów.
- **Powrót na Geocaching.com jednym kliknięciem** — w Jeżykk klikasz *Eksportuj → Wyślij na Geocaching.com*, a skrypt sam wgrywa plik draftów i przekazuje listę **FP** oraz zdjęcia z podpisami.
- **Kolejka publikacji** — przycisk **Publikuj kolejkę** przechodzi po kolei przez drafty z przerwami między wpisami, automatycznie dodaje zdjęcia i przyznaje zaznaczone **FP**. Na pasku widzisz też liczniki oczekujących FP i zdjęć.
- **Szybkie czyszczenie draftów** — przycisk **✕ Usuń wszystkie drafty** wywołuje usuwanie starych wpisów przed wgraniem poprawionej paczki (żeby GC nie odrzucił duplikatów).
- **Podgląd danych o skrzynkach w Jeżykk** — na żądanie pobiera nazwy, typy, D/T, rozmiar, autora i liczbę FP bezpośrednio z Twojej przeglądarki (domyślnie anonimowo; opcjonalnie z użyciem sesji zalogowanego konta w Ustawieniach Jeżykk).

---

## Jak wygląda typowa praca

1. Wejdź na [geocaching.com/account/drafts](https://www.geocaching.com/account/drafts) i kliknij **Edytuj w Jeżykk**.
2. Edytuj logi, dodaj zdjęcia i zaznacz punkty **FP** w [draft.geopyra.pl](https://draft.geopyra.pl).
3. Na stronie draftów kliknij **✕ Usuń wszystkie drafty**, a w Jeżykk wybierz **Eksportuj → Wyślij na Geocaching.com**.
4. Gdy paczka się wgra, kliknij **Publikuj kolejkę**.

---

## Prywatność i ważne informacje

- **100% lokalnie** — Twoje drafty, zdjęcia, punkty FP i ustawienia zostają wyłącznie w przeglądarce. Nic nie jest wysyłane na żaden zewnętrzny serwer poza samym Geocaching.com.
- **Uprawnienia** — skrypt działa tylko na stronie Jeżykk oraz na stronach draftów i publikacji logów w Geocaching.com (poza aktywną kolejką nie modyfikuje zwykłych stron skrzynek).
- **Narzędzie społecznościowe** — Jeżykk i ten skrypt są darmowe, niekomercyjne i nie są powiązane z Geocaching.com ani Groundspeak, Inc. Korzystasz z automatyzacji na własną odpowiedzialność; przed publikacją zawsze sprawdź treść logów, daty i wybrane FP.

Znalazłeś błąd (np. po zmianach na Geocaching.com)? Zgłoś go w zakładce **Issues** w tym repozytorium.
