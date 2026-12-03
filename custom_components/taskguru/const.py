"""Stałe integracji Task Guru."""

DOMAIN = "taskguru"
VERSION = "0.2.2"

CONF_NAME = "name"
CONF_PERSON = "person"
CONF_AVATAR = "avatar"

STORAGE_VERSION = 1

CARD_URL = "/taskguru/taskguru-card.js"

SIGNAL_UPDATE = "taskguru_update_{}"

EVENT_SCORED = "taskguru_scored"
EVENT_DAILY_MISSED = "taskguru_daily_missed"
EVENT_TODO_OVERDUE = "taskguru_todo_overdue"
EVENT_WEEK_ENDED = "taskguru_week_ended"

WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]

DEFAULT_POINTS = {"habits": 1, "dailies": 2, "todos": 3}
