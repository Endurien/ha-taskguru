"""Wspólna baza encji domownika."""

from __future__ import annotations

from homeassistant.helpers.device_registry import DeviceInfo
from homeassistant.helpers.dispatcher import async_dispatcher_connect
from homeassistant.helpers.entity import Entity

from .const import DOMAIN, SIGNAL_UPDATE, VERSION
from .member import Member


class TaskGuruEntity(Entity):
    _attr_has_entity_name = True
    _attr_should_poll = False

    def __init__(self, member: Member, key: str) -> None:
        self.member = member
        self._attr_unique_id = f"{member.entry.entry_id}_{key}"
        self._attr_device_info = DeviceInfo(
            identifiers={(DOMAIN, member.entry.entry_id)},
            name=member.name,
            manufacturer="Task Guru",
            model="Domownik",
            sw_version=VERSION,
        )

    async def async_added_to_hass(self) -> None:
        self.async_on_remove(
            async_dispatcher_connect(
                self.hass,
                SIGNAL_UPDATE.format(self.member.entry.entry_id),
                self.async_write_ha_state,
            )
        )
