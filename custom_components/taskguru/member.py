"""Logika jednego domownika: nawyki, codzienne, lista, punkty i rollover dnia."""

from __future__ import annotations

import uuid
from datetime import date, timedelta
from typing import Any

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers.dispatcher import async_dispatcher_send
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util

from .const import (
    CONF_NAME,
    CONF_PERSON,
    DEFAULT_POINTS,
    DOMAIN,
    EVENT_DAILY_MISSED,
    EVENT_SCORED,
    EVENT_TODO_OVERDUE,
    EVENT_WEEK_ENDED,
    SIGNAL_UPDATE,
    STORAGE_VERSION,
    WEEKDAYS,
)

HISTORY_DAYS = 400
KINDS = {"habit": "habits", "daily": "dailies", "todo": "todos"}
DEFAULT_SECTIONS = {
    "habits": {"name": "Nawyki", "icon": "mdi:repeat"},
    "dailies": {"name": "Codzienne", "icon": "mdi:calendar-check"},
}
DEFAULT_LIST = {"id": "main", "name": "Lista", "icon": "mdi:format-list-checks"}


def today() -> date:
    """Dzisiejsza data w strefie czasowej HA."""
    return dt_util.now().date()


def _new_id() -> str:
    return uuid.uuid4().hex[:8]


class Member:
    """Dane i operacje jednego domownika."""

    def __init__(self, hass: HomeAssistant, entry: ConfigEntry) -> None:
        self.hass = hass
        self.entry = entry
        self._store = Store(hass, STORAGE_VERSION, f"{DOMAIN}.{entry.entry_id}")
        self.data: dict[str, Any] = {}

    # ---------- konfiguracja ----------
    @property
    def person(self) -> str | None:
        return self.entry.data.get(CONF_PERSON) or None

    @property
    def name(self) -> str:
        """Imię na żywo z encji person (fallback: zapisane przy dodawaniu)."""
        state = self.hass.states.get(self.person) if self.person else None
        return state.name if state else self.entry.data[CONF_NAME]

    @property
    def avatar(self) -> str | None:
        state = self.hass.states.get(self.person) if self.person else None
        return state.attributes.get("entity_picture") if state else None

    # ---------- zapis ----------
    async def async_load(self) -> None:
        stored = await self._store.async_load() or {}
        self.data = {
            "habits": [],
            "dailies": [],
            "todos": [],
            "history": {},
            "last_day": today().isoformat(),
            **stored,
        }
        sections = self.data.get("sections") or {}
        self.data["sections"] = {k: {**v, **sections.get(k, {})} for k, v in DEFAULT_SECTIONS.items()}
        if not self.data.get("lists"):
            self.data["lists"] = [dict(DEFAULT_LIST)]
        first = self.data["lists"][0]["id"]
        ids = {lst["id"] for lst in self.data["lists"]}
        for todo in self.data["todos"]:
            if todo.get("list_id") not in ids:
                todo["list_id"] = first
        self.rollover()

    async def async_remove(self) -> None:
        await self._store.async_remove()

    def _changed(self) -> None:
        self._store.async_delay_save(lambda: self.data, 1)
        async_dispatcher_send(self.hass, SIGNAL_UPDATE.format(self.entry.entry_id))

    def _fire(self, event: str, extra: dict[str, Any]) -> None:
        self.hass.bus.async_fire(
            event, {"member": self.name, "entry_id": self.entry.entry_id, **extra}
        )

    # ---------- punkty ----------
    def _add_points(self, points: int) -> None:
        key = today().isoformat()
        hist = self.data["history"]
        hist[key] = hist.get(key, 0) + points

    def _sum(self, start: date, end: date) -> int:
        s, e = start.isoformat(), end.isoformat()
        return sum(v for k, v in self.data["history"].items() if s <= k <= e)

    @property
    def week_start(self) -> date:
        t = today()
        return t - timedelta(days=t.weekday())

    @property
    def week_points(self) -> int:
        return self._sum(self.week_start, today())

    @property
    def last_week_points(self) -> int:
        ws = self.week_start
        return self._sum(ws - timedelta(days=7), ws - timedelta(days=1))

    @property
    def month_points(self) -> int:
        t = today()
        return self._sum(t.replace(day=1), t)

    def monthly(self, months: int = 12) -> dict[str, int]:
        """Suma punktów w każdym z ostatnich miesięcy, {'2026-12': 45}."""
        t = today()
        keys: list[str] = []
        y, m = t.year, t.month
        for _ in range(months):
            keys.append(f"{y:04d}-{m:02d}")
            m -= 1
            if m == 0:
                y, m = y - 1, 12
        out = {k: 0 for k in reversed(keys)}
        for day, pts in self.data["history"].items():
            if day[:7] in out:
                out[day[:7]] += pts
        return out

    def weeks(self, count: int = 8) -> list[dict[str, Any]]:
        """Punkty z ostatnich tygodni (bieżący na końcu)."""
        ws = self.week_start
        out = []
        for i in range(count - 1, -1, -1):
            start = ws - timedelta(days=7 * i)
            out.append(
                {"start": start.isoformat(), "points": self._sum(start, start + timedelta(days=6))}
            )
        return out

    # ---------- widok dla karty ----------
    def is_due_today(self, daily: dict[str, Any]) -> bool:
        return WEEKDAYS[today().weekday()] in daily.get("days", WEEKDAYS)

    def snapshot(self) -> dict[str, Any]:
        t = today().isoformat()
        dailies = [{**d, "due_today": self.is_due_today(d)} for d in self.data["dailies"]]
        todos = self.data["todos"]
        return {
            "sections": self.data["sections"],
            "lists": self.data["lists"],
            "habits": self.data["habits"],
            "dailies": dailies,
            "todos": todos,
            "week_points": self.week_points,
            "last_week_points": self.last_week_points,
            "month_points": self.month_points,
            "monthly": self.monthly(),
            "weeks": self.weeks(),
            "dailies_left": sum(1 for d in dailies if d["due_today"] and not d.get("done")),
            "todos_open": sum(1 for x in todos if not x.get("done")),
            "todos_overdue": sum(
                1 for x in todos if not x.get("done") and x.get("due") and x["due"] < t
            ),
            "best_streak": max(
                [d.get("best_streak", 0) for d in dailies]
                + [d.get("streak", 0) + (1 if d.get("done") else 0) for d in dailies]
                + [0]
            ),
        }

    # ---------- listy ----------
    def _list_id(self, list_id: str | None) -> str:
        if not list_id:
            return self.data["lists"][0]["id"]
        if not any(lst["id"] == list_id for lst in self.data["lists"]):
            raise ServiceValidationError(f"Nie ma listy {list_id}")
        return list_id

    def add_list(self, name: str, icon: str = "") -> str:
        if not name.strip():
            raise ServiceValidationError("Nazwa listy nie może być pusta")
        lst = {"id": _new_id(), "name": name.strip(), "icon": icon or "mdi:format-list-bulleted"}
        self.data["lists"].append(lst)
        self._changed()
        return lst["id"]

    def update_list(self, list_id: str, name: str | None = None, icon: str | None = None) -> None:
        if list_id in self.data["sections"]:
            target = self.data["sections"][list_id]
        else:
            target = next((x for x in self.data["lists"] if x["id"] == list_id), None)
            if target is None:
                raise ServiceValidationError(f"Nie ma listy {list_id}")
        if name is not None:
            if not name.strip():
                raise ServiceValidationError("Nazwa listy nie może być pusta")
            target["name"] = name.strip()
        if icon is not None:
            target["icon"] = icon
        self._changed()

    def remove_list(self, list_id: str) -> None:
        if list_id in self.data["sections"]:
            raise ServiceValidationError("Sekcji Nawyki/Codzienne nie można usunąć, tylko zmienić nazwę")
        if len(self.data["lists"]) <= 1:
            raise ServiceValidationError("Musi zostać przynajmniej jedna lista")
        self._list_id(list_id)
        self.data["lists"] = [x for x in self.data["lists"] if x["id"] != list_id]
        self.data["todos"] = [t for t in self.data["todos"] if t.get("list_id") != list_id]
        self._changed()

    # ---------- operacje na zadaniach ----------
    def _find(self, task_id: str) -> tuple[str, dict[str, Any]]:
        for kind in ("habits", "dailies", "todos"):
            for task in self.data[kind]:
                if task["id"] == task_id:
                    return kind, task
        raise ServiceValidationError(f"Nie znaleziono zadania {task_id} u {self.name}")

    def add_task(
        self,
        type: str,  # noqa: A002
        title: str,
        points: int | None = None,
        notes: str = "",
        up: bool = True,
        down: bool = False,
        days: list[str] | None = None,
        due: date | str | None = None,
        icon: str = "",
        list_id: str | None = None,
        checklist: list | None = None,
    ) -> str:
        kind = KINDS[type]
        if not title.strip():
            raise ServiceValidationError("Nazwa zadania nie może być pusta")
        task: dict[str, Any] = {
            "id": _new_id(),
            "title": title.strip(),
            "icon": icon or "",
            "notes": notes,
            "points": DEFAULT_POINTS[kind] if points is None else int(points),
            "created": today().isoformat(),
        }
        if kind == "habits":
            task.update(state=0, up_total=0, down_total=0)
        elif kind == "dailies":
            task.update(days=list(days or WEEKDAYS), done=False, streak=0, best_streak=0)
        else:
            task.update(
                due=_iso(due),
                done=False,
                completed=None,
                list_id=self._list_id(list_id),
                checklist=_checklist(checklist or []),
            )
        self.data[kind].append(task)
        self._changed()
        return task["id"]

    def update_task(self, task_id: str, **fields: Any) -> None:
        kind, task = self._find(task_id)
        allowed = {"title", "notes", "points", "icon"}
        allowed |= {"days"} if kind == "dailies" else set()
        allowed |= {"due", "list_id", "checklist"} if kind == "todos" else set()
        for key, value in fields.items():
            if key not in allowed:
                continue
            if key == "due":
                value = _iso(value)
            elif key == "points":
                value = int(value)
            elif key == "title":
                value = str(value).strip()
                if not value:
                    raise ServiceValidationError("Nazwa zadania nie może być pusta")
            elif key == "list_id":
                value = self._list_id(value)
            elif key == "checklist":
                value = _checklist(value or [])
            task[key] = value
        self._changed()

    def remove_task(self, task_id: str) -> None:
        kind, task = self._find(task_id)
        self.data[kind].remove(task)
        self._changed()

    def score(self, task_id: str, direction: str | None = None) -> None:
        kind, task = self._find(task_id)
        pts = int(task.get("points", 1))
        if kind == "habits":
            # cykl: start (0) -> zielony (+1) -> czerwony (-1) -> start (0)
            old = int(task.get("state", 0))
            direction = direction or "cycle"
            if direction == "toggle":
                direction = "cycle"
            new = {"cycle": {0: 1, 1: -1, -1: 0}[old], "up": 1, "down": -1, "reset": 0}[direction]
            if new == old:
                return
            task["state"] = new
            delta = (new - old) * pts
            direction = {1: "up", -1: "down", 0: "reset"}[new]
        else:
            done = bool(task.get("done"))
            direction = direction or "toggle"
            target = (not done) if direction == "toggle" else (direction == "up")
            if target == done:
                return
            task["done"] = target
            if kind == "todos":
                task["completed"] = today().isoformat() if target else None
            delta = pts if target else -pts
            direction = "up" if target else "down"
        self._add_points(delta)
        self._fire(
            EVENT_SCORED,
            {
                "task_id": task_id,
                "title": task["title"],
                "type": kind,
                "direction": direction,
                "points": delta,
                "week_points": self.week_points,
            },
        )
        self._changed()

    def checklist_add(self, task_id: str, text: str) -> None:
        kind, task = self._find(task_id)
        if kind != "todos":
            raise ServiceValidationError("Podlista jest tylko dla zadań z listy")
        task.setdefault("checklist", []).append({"id": _new_id(), "text": text.strip(), "done": False})
        self._changed()

    def _item(self, task_id: str, item_id: str) -> tuple[dict, dict]:
        _, task = self._find(task_id)
        for item in task.get("checklist", []):
            if item["id"] == item_id:
                return task, item
        raise ServiceValidationError(f"Nie znaleziono punktu {item_id}")

    def checklist_toggle(self, task_id: str, item_id: str) -> None:
        _, item = self._item(task_id, item_id)
        item["done"] = not item["done"]
        self._changed()

    def checklist_remove(self, task_id: str, item_id: str) -> None:
        task, item = self._item(task_id, item_id)
        task["checklist"].remove(item)
        self._changed()

    def clear_completed(self, list_id: str | None = None) -> None:
        self.data["todos"] = [
            t
            for t in self.data["todos"]
            if not t.get("done") or (list_id and t.get("list_id") != list_id)
        ]
        self._changed()

    # ---------- koniec dnia ----------
    def rollover(self, now_day: date | None = None) -> None:
        """Zamyka minione dni (także te, gdy HA był wyłączony)."""
        t = now_day or today()
        last = date.fromisoformat(self.data.get("last_day", t.isoformat()))
        if last >= t:
            return
        yesterday = t - timedelta(days=1)
        d = last
        while d < t:
            self._end_day(d, fire=(d == yesterday))
            d += timedelta(days=1)
        self.data["last_day"] = t.isoformat()

        if t.weekday() == 0:
            prev_start = t - timedelta(days=7)
            self._fire(
                EVENT_WEEK_ENDED,
                {
                    "week_start": prev_start.isoformat(),
                    "points": self._sum(prev_start, yesterday),
                },
            )

        ts = t.isoformat()
        for todo in self.data["todos"]:
            if not todo.get("done") and todo.get("due") and todo["due"] < ts:
                self._fire(
                    EVENT_TODO_OVERDUE,
                    {"task_id": todo["id"], "title": todo["title"], "due": todo["due"]},
                )

        cutoff = (t - timedelta(days=HISTORY_DAYS)).isoformat()
        self.data["history"] = {k: v for k, v in self.data["history"].items() if k >= cutoff}
        self._changed()

    def _end_day(self, d: date, fire: bool) -> None:
        wd = WEEKDAYS[d.weekday()]
        for task in self.data["dailies"]:
            if wd in task.get("days", WEEKDAYS):
                if task.get("done"):
                    task["streak"] = task.get("streak", 0) + 1
                    task["best_streak"] = max(task.get("best_streak", 0), task["streak"])
                else:
                    if fire:
                        self._fire(
                            EVENT_DAILY_MISSED,
                            {
                                "task_id": task["id"],
                                "title": task["title"],
                                "lost_streak": task.get("streak", 0),
                            },
                        )
                    task["streak"] = 0
            task["done"] = False
        for task in self.data["habits"]:
            state = int(task.get("state", 0))
            if state == 1:
                task["up_total"] = task.get("up_total", 0) + 1
            elif state == -1:
                task["down_total"] = task.get("down_total", 0) + 1
            task["state"] = 0


def _iso(value: date | str | None) -> str | None:
    if not value:
        return None
    if isinstance(value, date):
        return value.isoformat()
    return date.fromisoformat(str(value)[:10]).isoformat()


def _checklist(items: list) -> list[dict[str, Any]]:
    out = []
    for item in items:
        if isinstance(item, str):
            item = {"text": item}
        text = str(item.get("text", "")).strip()
        if text:
            out.append({"id": item.get("id") or _new_id(), "text": text, "done": bool(item.get("done"))})
    return out
