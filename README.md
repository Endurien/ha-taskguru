# Task Guru dla Home Assistant

Zadania w stylu Habitica, ale bez grywalizacji. Każda osoba (encja `person` z HA) ma swoją kolumnę:

- **Awatar, imię i punkty tygodnia** u góry. Imię i zdjęcie biorą się z Ustawienia → Osoby.
- **Nawyki** jako przyciski: 1 klik = zielony (+pkt), 2 kliki = czerwona obwódka (−pkt), 3 kliki = start. O północy wracają do startu.
- **Codzienne** na wybrane dni tygodnia, z **seriami** 🔥 i rekordem
- **Listy**, ile chcesz (np. „Lista”, „Zakupy”, „Szkoła”), z własną nazwą i ikoną. Zadania mają termin i podlistę.
- **Okno edycji** (pop-up, jak wydarzenie w Outlooku): rodzaj, osoba, lista, nazwa, ikona, dni, termin, podlista, punkty, notatka
- **Punkty tygodniowe** zerowane w poniedziałek o północy, a w **Statystykach** ranking, miesiące, tygodnie, serie
- **Zdarzenia** do automatyzacji i powiadomień
- Każda lista jest też natywną listą **To-do** w HA (działa z Assist i głosem)

## Instalacja

### Przez HACS (repozytorium własne)
1. Wrzuć zawartość tego folderu do repozytorium na GitHubie (np. `ha-taskguru`).
2. HACS → menu ⋮ → **Niestandardowe repozytoria** → wklej URL repo, typ **Integracja**.
3. Zainstaluj **Task Guru** i zrestartuj HA.

### Ręcznie
Skopiuj `custom_components/taskguru` do `/config/custom_components/` i zrestartuj HA.

Wymaga Home Assistant **2024.11** lub nowszego.

## Konfiguracja
**Ustawienia → Urządzenia i usługi → Dodaj integrację → Task Guru → wybierz osobę.**
Powtórz dla każdej osoby (4×). Imię i zdjęcie zmieniasz w **Ustawienia → Osoby**, a karta pobiera je na bieżąco.

Każda osoba dostaje:
| Encja | Co pokazuje |
|---|---|
| `sensor.<imię>_punkty_tygodnia` | punkty w tym tygodniu, w atrybutach są wszystkie zadania i listy |
| `sensor.<imię>_punkty_miesiaca` | punkty w tym miesiącu (zapisywane w historii HA) |
| `todo.<imię>_<nazwa listy>` | każda lista jako natywna lista To-do |

## Karta
Karta ładuje się sama, bez dodawania zasobu. Pod tablet z 4 osobami obok siebie:

```yaml
type: custom:taskguru-card
title: Zadania domowe
columns: 4
```

Najlepiej w widoku **Panel** (jedna karta na cały ekran). Bez `columns` liczba kolumn dopasowuje się do szerokości ekranu.
Bez `entities` karta sama znajduje wszystkie osoby. Żeby wybrać osoby lub ustawić kolejność:

```yaml
entities:
  - sensor.tata_punkty_tygodnia
  - sensor.paulina_punkty_tygodnia
  - sensor.jula_punkty_tygodnia
  - sensor.hania_punkty_tygodnia
```

**Obsługa:**
- **Nawyk:** klik zmienia stan (start → zielony → czerwony → start). Przytrzymanie palcem (albo prawy klik) otwiera edycję.
- **Codzienne / lista:** kwadrat odhacza, klik w nazwę otwiera okno edycji.
- **+ Dodaj zadanie** (u góry albo pod osobą) otwiera puste okno. Mały **+** przy nagłówku sekcji dodaje od razu do tej sekcji lub listy.
- **Nagłówek sekcji** (np. „NAWYKI”, „ZAKUPY”): klik zmienia nazwę i ikonę. Przy listach jest też opcja usunięcia.
- **Ikona listy obok „Dodaj zadanie”** dodaje nową listę.
- **Ikony:** siatka gotowych ikon albo dowolna z materialdesignicons.com (`mdi:nazwa`).

## Punkty
| Rodzaj | Domyślnie | Uwagi |
|---|---|---|
| Nawyk | ±1 | zielony = +, czerwony = −, start = 0 (raz dziennie) |
| Codzienne | 2 | odhaczenie cofnięte tego samego dnia odejmuje punkty |
| Lista | 3 | |

Punkty da się zmienić przy każdym zadaniu. Historia dzienna trzyma się ok. 400 dni, z niej liczone są tygodnie i miesiące.
Seria rośnie o północy, jeśli zadanie było zrobione w zaplanowany dzień; niezrobione zeruje serię. Dni poza harmonogramem nie przerywają serii.

## Akcje (usługi)
Wszystkie mają jako cel (`target`) sensor punktów tygodnia danej osoby:
`taskguru.add_task`, `update_task`, `remove_task`, `score`, `checklist_add`, `checklist_toggle`, `checklist_remove`, `clear_completed`, `add_list`, `update_list`, `remove_list`.

W `score` dla nawyku: `direction: cycle` (jak klik), albo `up` / `down` / `reset` (ustawia stan wprost).

```yaml
action: taskguru.add_task
target:
  entity_id: sensor.jula_punkty_tygodnia
data:
  type: daily        # habit | daily | todo
  title: Wynieść śmieci
  days: [tue, fri]
  points: 3
```

## Zdarzenia do automatyzacji
| Zdarzenie | Kiedy |
|---|---|
| `taskguru_scored` | każde odhaczenie lub kliknięcie +/− (`member`, `title`, `points`, `week_points`) |
| `taskguru_daily_missed` | o północy, gdy codzienne nie zostało zrobione (`lost_streak`) |
| `taskguru_todo_overdue` | o północy, dla każdej pozycji listy po terminie |
| `taskguru_week_ended` | w poniedziałek o północy (`points` z minionego tygodnia) |

Przydatne atrybuty sensora: `dailies_left`, `todos_open`, `todos_overdue`, `best_streak`, `last_week_points`.

### Przykład: przypomnienie wieczorem
```yaml
alias: Przypomnienie o codziennych – Hania
triggers:
  - trigger: time
    at: "19:30:00"
conditions:
  - condition: template
    value_template: "{{ state_attr('sensor.hania_punkty_tygodnia', 'dailies_left') | int(0) > 0 }}"
actions:
  - action: notify.mobile_app_telefon_hani
    data:
      title: Zostały zadania
      message: >
        Do zrobienia jeszcze {{ state_attr('sensor.hania_punkty_tygodnia', 'dailies_left') }} codzienne.
```

### Przykład: podsumowanie tygodnia
```yaml
alias: Podsumowanie tygodnia
triggers:
  - trigger: event
    event_type: taskguru_week_ended
actions:
  - action: notify.mobile_app_telefon
    data:
      title: "Tydzień {{ trigger.event.data.member }}"
      message: "Zdobyte punkty: {{ trigger.event.data.points }}"
```

## Gdzie są dane
`/config/.storage/taskguru.<entry_id>`. Są w kopii zapasowej HA. Usunięcie osoby z integracji kasuje jej zadania.
