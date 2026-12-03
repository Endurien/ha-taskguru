"""Task Guru — nawyki, codzienne i listy zadań dla domowników w Home Assistant."""

from __future__ import annotations

from pathlib import Path

from homeassistant.config_entries import ConfigEntry
from homeassistant.const import Platform
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.event import async_track_time_change

from .const import CARD_URL, DOMAIN, VERSION
from .member import Member

PLATFORMS = [Platform.SENSOR, Platform.TODO]
CONFIG_SCHEMA = cv.config_entry_only_config_schema(DOMAIN)

type TaskGuruConfigEntry = ConfigEntry[Member]


async def async_setup(hass: HomeAssistant, config: dict) -> bool:
    """Udostępnia kartę Lovelace (ładowana automatycznie, bez dodawania zasobu)."""
    from homeassistant.components.frontend import add_extra_js_url
    from homeassistant.components.http import StaticPathConfig

    card = Path(__file__).parent / "www" / "taskguru-card.js"
    await hass.http.async_register_static_paths(
        [StaticPathConfig(CARD_URL, str(card), cache_headers=False)]
    )
    add_extra_js_url(hass, f"{CARD_URL}?v={VERSION}")
    return True


async def async_setup_entry(hass: HomeAssistant, entry: TaskGuruConfigEntry) -> bool:
    member = Member(hass, entry)
    await member.async_load()
    entry.runtime_data = member

    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)

    @callback
    def _midnight(_now) -> None:
        member.rollover()

    entry.async_on_unload(
        async_track_time_change(hass, _midnight, hour=0, minute=0, second=2)
    )
    entry.async_on_unload(entry.add_update_listener(_reload))
    return True


async def _reload(hass: HomeAssistant, entry: ConfigEntry) -> None:
    await hass.config_entries.async_reload(entry.entry_id)


async def async_unload_entry(hass: HomeAssistant, entry: TaskGuruConfigEntry) -> bool:
    return await hass.config_entries.async_unload_platforms(entry, PLATFORMS)


async def async_remove_entry(hass: HomeAssistant, entry: ConfigEntry) -> None:
    """Usunięcie domownika kasuje jego zadania."""
    await Member(hass, entry).async_remove()
