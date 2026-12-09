"""Celery configuration module for the API component.

This module initializes the Celery application with the appropriate
broker, backend, and timezone settings, and defines task routing.
"""

import os
from typing import Any
from celery import Celery

CONTROL_HOST: str = os.getenv("CONTROL_HOST", "localhost")
REDIS_URL: str = os.getenv("REDIS_URL") or f"redis://{CONTROL_HOST}:23437/0"
TIMEZONE: str = os.getenv("TZ", "Europe/Madrid")

app: Celery = Celery("neuralforge_launcher", broker=REDIS_URL, backend=REDIS_URL)

app.conf.task_routes = {
    "tasks.manage_study": {"queue": "managers"},
    "tasks.train_on_gpu": {"queue": "gpus"},
}

celery_settings: dict[str, Any] = {
    "timezone": TIMEZONE,
    "enable_utc": False,
    "task_acks_late": True,
    "worker_prefetch_multiplier": 1,
    "result_expires": 604800,  # 7 days (matches manager and invoker)
    "broker_transport_options": {"visibility_timeout": 604800},  # 7 days
}

app.conf.update(celery_settings)
