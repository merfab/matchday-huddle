"""What leaves our server when something breaks: the error, and nothing personal."""

import json
import logging
import os
import sys
import unittest
from unittest.mock import patch

import sentry_sdk
from fastapi import FastAPI, HTTPException, Request
from fastapi.testclient import TestClient
from sentry_sdk.transport import Transport

_BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if _BACKEND_DIR not in sys.path:
    sys.path.insert(0, _BACKEND_DIR)

from backend.src import monitoring  # noqa: E402

# Reports quote nearby source lines, so the private values stay away from the routes.
_VISITOR_IP = "203.0.113.9"


class MonitoringTests(unittest.TestCase):
    def setUp(self) -> None:
        self.sent: list[dict] = []
        sent = self.sent

        class Recorder(Transport):
            def capture_envelope(self, envelope) -> None:
                sent.extend(item.payload.json for item in envelope.items if item.payload.json)

        real_init = sentry_sdk.init
        env = {"SENTRY_DSN": "https://key@o1.ingest.sentry.io/1"}
        with (
            patch.dict(os.environ, env),
            patch.object(sentry_sdk, "init", lambda **kw: real_init(**kw, transport=Recorder)),
        ):
            monitoring.init_monitoring()
        self.addCleanup(real_init)  # no DSN: switched off again

        app = FastAPI()

        @app.post("/crash")
        async def crash(request: Request):
            secret_local = (await request.json())["email"]
            raise RuntimeError("boom" if secret_local else "")

        @app.post("/logged")
        async def logged():
            logging.getLogger("app").warning("visitor %s blocked", _VISITOR_IP)
            logging.getLogger("app").error("lookup failed", exc_info=ValueError("bad"))
            raise HTTPException(status_code=500, detail="Try again shortly.")

        @app.post("/provider-down")
        async def provider_down():
            raise HTTPException(status_code=502, detail="Football API could not be reached.")

        self.client = TestClient(app, raise_server_exceptions=False)

    def _post(self, path: str) -> None:
        self.client.post(
            f"{path}?q=query-secret",
            json={"email": "ana@example.com"},
            headers={
                "cookie": "mdh_bracket_session=cookie-secret",
                "x-admin-token": "admin-secret",
                "cf-connecting-ip": _VISITOR_IP,
            },
        )

    def test_a_crash_is_reported_without_personal_data(self) -> None:
        self._post("/crash")
        self.assertEqual([e["exception"]["values"][-1]["value"] for e in self.sent], ["boom"])
        text = json.dumps(self.sent)
        self.assertIn("/crash", text)
        for private in ("ana@", "query-secret", "cookie-secret", "admin-secret", _VISITOR_IP):
            self.assertNotIn(private, text)

    def test_a_logged_error_is_reported_once_without_earlier_log_lines(self) -> None:
        self._post("/logged")
        self.assertEqual(len(self.sent), 1)
        self.assertNotIn(_VISITOR_IP, json.dumps(self.sent))

    def test_a_deliberate_provider_error_is_not_reported(self) -> None:
        self._post("/provider-down")
        sentry_sdk.flush()
        self.assertEqual(self.sent, [])

    def test_off_without_a_dsn(self) -> None:
        with (
            patch.dict(os.environ, {"SENTRY_DSN": ""}),
            patch.object(sentry_sdk, "init") as init,
        ):
            monitoring.init_monitoring()
        init.assert_not_called()
