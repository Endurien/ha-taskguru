"""Konfiguracja przez UI: jeden wpis = jedna osoba (encja person) z HA.

Imię i zdjęcie są brane na bieżąco z encji person (Ustawienia → Osoby).
"""

from __future__ import annotations

from typing import Any

import voluptuous as vol

from homeassistant.config_entries import ConfigFlow, ConfigFlowResult
from homeassistant.helpers.selector import EntitySelector, EntitySelectorConfig

from .const import CONF_NAME, CONF_PERSON, DOMAIN


class TaskGuruConfigFlow(ConfigFlow, domain=DOMAIN):
    VERSION = 1

    async def async_step_user(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        if user_input is not None:
            person = user_input[CONF_PERSON]
            await self.async_set_unique_id(person)
            self._abort_if_unique_id_configured()
            state = self.hass.states.get(person)
            name = state.name if state else person.split(".", 1)[-1].title()
            return self.async_create_entry(
                title=name, data={CONF_PERSON: person, CONF_NAME: name}
            )

        configured = [e.unique_id for e in self._async_current_entries()]
        schema = vol.Schema(
            {
                vol.Required(CONF_PERSON): EntitySelector(
                    EntitySelectorConfig(domain="person", exclude_entities=configured)
                )
            }
        )
        return self.async_show_form(step_id="user", data_schema=schema)
