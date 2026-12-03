"""Każda lista domownika jako natywna lista To-do HA (działa też z Assist / głosem)."""

from __future__ import annotations

from datetime import date, datetime

from homeassistant.components.todo import (
    TodoItem,
    TodoItemStatus,
    TodoListEntity,
    TodoListEntityFeature,
)
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.dispatcher import async_dispatcher_connect
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from . import TaskGuruConfigEntry
from .const import SIGNAL_UPDATE
from .entity import TaskGuruEntity


async def async_setup_entry(
    hass: HomeAssistant,
    entry: TaskGuruConfigEntry,
    async_add_entities: AddEntitiesCallback,
) -> None:
    member = entry.runtime_data
    known: dict[str, MemberTodoList] = {}

    @callback
    def _sync() -> None:
        """Dodaje/usuwa encje To-do, gdy zmieniają się listy."""
        ids = {lst["id"] for lst in member.data["lists"]}
        new = [MemberTodoList(member, lid) for lid in ids if lid not in known]
        for ent in new:
            known[ent.list_id] = ent
        if new:
            async_add_entities(new)
        registry = er.async_get(hass)
        for lid in [x for x in known if x not in ids]:
            ent = known.pop(lid)
            if ent.entity_id and registry.async_get(ent.entity_id):
                registry.async_remove(ent.entity_id)
            else:
                hass.async_create_task(ent.async_remove())

    _sync()
    entry.async_on_unload(
        async_dispatcher_connect(hass, SIGNAL_UPDATE.format(entry.entry_id), _sync)
    )


def _due(value: date | datetime | None) -> str | None:
    if value is None:
        return None
    if isinstance(value, datetime):
        value = value.date()
    return value.isoformat()


class MemberTodoList(TaskGuruEntity, TodoListEntity):
    _attr_supported_features = (
        TodoListEntityFeature.CREATE_TODO_ITEM
        | TodoListEntityFeature.UPDATE_TODO_ITEM
        | TodoListEntityFeature.DELETE_TODO_ITEM
        | TodoListEntityFeature.SET_DUE_DATE_ON_ITEM
        | TodoListEntityFeature.SET_DESCRIPTION_ON_ITEM
    )

    def __init__(self, member, list_id: str) -> None:
        # "main" zachowuje stary unique_id, żeby encja z v0.1 się nie zdublowała
        super().__init__(member, "todo" if list_id == "main" else f"todo_{list_id}")
        self.list_id = list_id

    @property
    def _list(self) -> dict:
        return next(
            (x for x in self.member.data["lists"] if x["id"] == self.list_id),
            {"name": "Lista", "icon": None},
        )

    @property
    def name(self) -> str:
        return self._list["name"]

    @property
    def icon(self) -> str | None:
        return self._list.get("icon") or "mdi:format-list-checks"

    @property
    def todo_items(self) -> list[TodoItem]:
        return [
            TodoItem(
                uid=t["id"],
                summary=t["title"],
                status=TodoItemStatus.COMPLETED if t.get("done") else TodoItemStatus.NEEDS_ACTION,
                due=date.fromisoformat(t["due"]) if t.get("due") else None,
                description=t.get("notes") or None,
            )
            for t in self.member.data["todos"]
            if t.get("list_id") == self.list_id
        ]

    async def async_create_todo_item(self, item: TodoItem) -> None:
        self.member.add_task(
            "todo",
            item.summary or "",
            notes=item.description or "",
            due=_due(item.due),
            list_id=self.list_id,
        )

    async def async_update_todo_item(self, item: TodoItem) -> None:
        self.member.update_task(
            item.uid,
            title=item.summary,
            notes=item.description or "",
            due=_due(item.due),
        )
        if item.status is not None:
            self.member.score(
                item.uid, "up" if item.status == TodoItemStatus.COMPLETED else "down"
            )

    async def async_delete_todo_items(self, uids: list[str]) -> None:
        for uid in uids:
            self.member.remove_task(uid)
