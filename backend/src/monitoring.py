"""Error alerts through Sentry. Off unless SENTRY_DSN is set."""

import logging
import os

import sentry_sdk
from sentry_sdk.integrations.fastapi import FastApiIntegration
from sentry_sdk.integrations.logging import LoggingIntegration
from sentry_sdk.integrations.starlette import StarletteIntegration


def init_monitoring() -> None:
    dsn = os.getenv("SENTRY_DSN")
    if not dsn:
        return
    # We answer 5xx on purpose when a provider is down; what we didn't expect, we log as an error.
    expected: set[int] = set()
    sentry_sdk.init(
        dsn=dsn,
        environment="production",
        release=os.getenv("RENDER_GIT_COMMIT"),
        auto_enabling_integrations=False,
        integrations=[
            StarletteIntegration(failed_request_status_codes=expected),
            FastApiIntegration(failed_request_status_codes=expected),
            LoggingIntegration(level=None, breadcrumb_level=None, event_level=logging.ERROR),
        ],
        # The SDK collects most of this by default: chat questions, bracket names and
        # emails, session cookies and IP addresses would all leave our server.
        auto_session_tracking=False,
        max_breadcrumbs=0,
        data_collection={
            "user_info": False,
            "cookies": {"mode": "off"},
            "http_headers": {"request": {"mode": "off"}},
            "http_bodies": [],
            "url_query_params": {"mode": "off"},
            "gen_ai": {"inputs": False, "outputs": False},
            "database_query_data": False,
            "stack_frame_variables": False,
        },
    )
