"""Sensory punktów + akcje (usługi) do zarządzania zadaniami."""

from __future__ import annotations

import copy
from typing import Any

import voluptuous as vol

from homeassistant.components.sensor import SensorEntity, SensorStateClass
from homeassistant.core import HomeAssistant
from homeassistant.helpers import config_validation as cv, entity_platform
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from . import TaskGuruConfigEntry
from .const import WEEKDAYS
from .entity import TaskGuruEntity

_DAYS = vol.All(cv.ensure_list, [vol.In(WEEKDAYS)])
_DUE = vol.Any(None, "", cv.date)
_CHECKLIST = vol.All(cv.ensure_list, [vol.Any(cv.string, dict)])

SERVICES: dict[str, tuple[dict, str]] = {
    "add_task": (
        {
            vol.Required("type"): vol.In(["habit", "daily", "todo"]),
            vol.Required("title"): cv.string,
            vol.Optional("points"): vol.Coerce(int),
            vol.Optional("notes"): cv.string,
            vol.Optional("days"): _DAYS,
            vol.Optional("due"): _DUE,
            vol.Optional("icon"): cv.string,
            vol.Optional("list_id"): cv.string,
            vol.Optional("checklist"): _CHECKLIST,
        },
        "async_add_task",
    ),
    "update_task": (
        {
            vol.Required("task_id"): cv.string,
            vol.Optional("title"): cv.string,
            vol.Optional("points"): vol.Coerce(int),
            vol.Optional("notes"): cv.string,
            vol.Optional("days"): _DAYS,
            vol.Optional("due"): _DUE,
            vol.Optional("icon"): cv.string,
            vol.Optional("list_id"): cv.string,
            vol.Optional("checklist"): _CHECKLIST,
        },
        "async_update_task",
    ),
    "remove_task": ({vol.Required("task_id"): cv.string}, "async_remove_task"),
    "score": (
        {
            vol.Required("task_id"): cv.string,
            vol.Optional("direction"): vol.In(["cycle", "up", "down", "reset", "toggle"]),
        },
        "async_score",
    ),
    "checklist_add": (
        {vol.Required("task_id"): cv.string, vol.Required("text"): cv.string},
        "async_checklist_add",
    ),
    "checklist_toggle": (
        {vol.Required("task_id"): cv.string, vol.Required("item_id"): cv.string},
        "async_checklist_toggle",
    ),
    "checklist_remove": (
        {vol.Required("task_id"): cv.string, vol.Required("item_id"): cv.string},
        "async_checklist_remove",
    ),
    "clear_completed": ({vol.Optional("list_id"): cv.string}, "async_clear_completed"),
    "add_list": (
        {vol.Required("name"): cv.string, vol.Optional("icon"): cv.string},
        "async_add_list",
    ),
    "update_list": (
        {
            vol.Required("list_id"): cv.string,
            vol.Optional("name"): cv.string,
            vol.Optional("icon"): cv.string,
        },
        "async_update_list",
    ),
    "remove_list": ({vol.Required("list_id"): cv.string}, "async_remove_list"),
}


async def async_setup_entry(
    hass: HomeAssistant,
    entry: TaskGuruConfigEntry,
    async_add_entities: AddEntitiesCallback,
) -> None:
    member = entry.runtime_data
    async_add_entities([WeekPointsSensor(member), MonthPointsSensor(member)])

    platform = entity_platform.async_get_current_platform()
    for name, (schema, method) in SERVICES.items():
        platform.async_register_entity_service(name, schema, method)


class _PointsSensor(TaskGuruEntity, SensorEntity):
    _attr_state_class = SensorStateClass.MEASUREMENT
    _attr_native_unit_of_measurement = "pkt"

    # --- akcje wywoływane przez usługi (target: encja domownika) ---
    async def async_add_task(self, **kw: Any) -> None:
        self.member.add_task(**kw)

    async def async_update_task(self, task_id: str, **kw: Any) -> None:
        self.member.update_task(task_id, **kw)

    async def async_remove_task(self, task_id: str) -> None:
        self.member.remove_task(task_id)

    async def async_score(self, task_id: str, direction: str | None = None) -> None:
        self.member.score(task_id, direction)

    async def async_checklist_add(self, task_id: str, text: str) -> None:
        self.member.checklist_add(task_id, text)

    async def async_checklist_toggle(self, task_id: str, item_id: str) -> None:
        self.member.checklist_toggle(task_id, item_id)

    async def async_checklist_remove(self, task_id: str, item_id: str) -> None:
        self.member.checklist_remove(task_id, item_id)

    async def async_clear_completed(self, list_id: str | None = None) -> None:
        self.member.clear_completed(list_id)

    async def async_add_list(self, name: str, icon: str = "") -> None:
        self.member.add_list(name, icon)

    async def async_update_list(self, list_id: str, **kw: Any) -> None:
        self.member.update_list(list_id, **kw)

    async def async_remove_list(self, list_id: str) -> None:
        self.member.remove_list(list_id)


class WeekPointsSensor(_PointsSensor):
    """Główna encja domownika: punkty tygodnia + wszystkie dane dla karty."""

    _attr_name = "Punkty tygodnia"
    _attr_icon = "mdi:star-circle"
    _unrecorded_attributes = frozenset(
        {"habits", "dailies", "todos", "lists", "sections", "monthly", "weeks", "avatar", "person", "entry_id"}
    )

    def __init__(self, member) -> None:
        super().__init__(member, "week")

    @property
    def native_value(self) -> int:
        return self.member.week_points

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        return {
            "taskguru_member": True,
            "member_name": self.member.name,
            "entry_id": self.member.entry.entry_id,
            "person": self.member.person,
            "avatar": self.member.avatar,
            # głęboka kopia: HA porównuje stare i nowe atrybuty, więc nie mogą
            # wskazywać na te same (zmieniane w miejscu) listy, inaczej karta
            # nie dostaje zmian
            **copy.deepcopy(self.member.snapshot()),
        }


class MonthPointsSensor(_PointsSensor):
    """Punkty bieżącego miesiąca (do historii / statystyk HA)."""

    _attr_name = "Punkty miesiąca"
    _attr_icon = "mdi:calendar-star"

    def __init__(self, member) -> None:
        super().__init__(member, "month")

    @property
    def native_value(self) -> int:
        return self.member.month_points
