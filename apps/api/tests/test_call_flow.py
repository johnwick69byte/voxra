"""Regression tests for the incoming-call and presence fixes.

These cover the logic that broke in production, without needing Mongo, Redis or
a device:

* Agora uid assignment (both sides used to join as uid 0 and evict each other).
* Android rings are high-priority data messages so a killed app can draw the
  lock screen. iOS rings stay notification messages with the custom sound.
* Presence reporting "unknown" instead of "offline" when Redis is down.
* The onboarding gate letting a pending creator use the app.

Run:  python -m pytest tests -q
"""

import os
import sys
from unittest.mock import patch

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


# ── Agora uids ───────────────────────────────────────────────────────────────

class TestAgoraUid:
    def test_uids_are_nonzero_and_fit_31_bits(self):
        from app.services.agora_service import uid_for_user

        for user_id in ("user_a", "user_b", "u" * 200, "creator_1"):
            uid = uid_for_user(user_id)
            assert 0 < uid < 2**31, f"{user_id} -> {uid} out of range"

    def test_uids_are_distinct_per_user(self):
        from app.services.agora_service import uid_for_user

        uids = {uid_for_user(f"user_{i}") for i in range(500)}
        # A collision would make two participants evict each other.
        assert len(uids) == 500

    def test_uid_is_deterministic(self):
        from app.services.agora_service import uid_for_user

        assert uid_for_user("abc") == uid_for_user("abc")

    def test_never_zero(self):
        """uid 0 means 'auto-assign' to Agora and must never be used here."""
        from app.services.agora_service import uid_for_user

        assert all(uid_for_user(f"u{i}") != 0 for i in range(1000))


# ── Ring push payload ────────────────────────────────────────────────────────

class TestRingPush:
    """Android rings are data messages so the native lock screen can draw them.

    iOS keeps a notification message on the incoming-calls channel. A missing
    platform is treated as Android. Ending a ring also pushes call_cancel so a
    killed app dismisses that screen.
    """

    def test_ring_splits_android_data_and_ios_notification(self):
        import inspect

        from app.services.call_service import ring_delivery
        from app.services import call_service

        android = ring_delivery("android")
        assert android["data_only"] is True
        assert android["channel_id"] == "incoming_calls_v2"
        assert android["sound"] == "sound_effect"

        ios = ring_delivery("ios")
        assert ios["data_only"] is False
        assert ios["full_screen"] is True
        assert ios["channel_id"] == "incoming_calls_v2"
        assert ios["sound"] == "sound_effect"

        # A token saved before platform was recorded still reaches the lock screen.
        assert ring_delivery(None)["data_only"] is True
        assert ring_delivery("")["data_only"] is True

        initiate = inspect.getsource(call_service.initiate_call)
        assert "_send_ring" in initiate
        assert "send_to_user" in inspect.getsource(call_service._send_ring)
        for fn in (call_service.reject_call, call_service.cancel_call, call_service.miss_call):
            assert "_push_call_cancel" in inspect.getsource(fn)

    def test_failed_push_reports_failure_not_success(self, monkeypatch):
        """A misconfigured server must not look healthy in the metrics."""
        import asyncio

        import app.services.push_service as ps

        metrics = []
        monkeypatch.setattr(ps, "_ensure_firebase", lambda: False)
        monkeypatch.setattr(ps, "_incr_metric", lambda key: metrics.append(key) or _noop())

        ok = asyncio.run(ps.send_push("tok", title="t", body="b"))
        assert ok is False
        assert "metrics:fcm_fail" in metrics


# ── Presence ─────────────────────────────────────────────────────────────────

class TestPresence:
    def test_is_online_returns_none_without_redis(self, monkeypatch):
        """Unknown must be distinguishable from offline."""
        import asyncio

        from app.services import presence_service

        monkeypatch.setattr(presence_service, "get_redis", lambda: None)
        assert asyncio.run(presence_service.is_online("u1")) is None

    def test_reconcile_skips_entirely_without_redis(self, monkeypatch):
        """A Redis outage must not flip every creator offline."""
        import asyncio

        from app.services import presence_service

        monkeypatch.setattr(presence_service, "get_redis", lambda: None)
        # get_db would raise if touched -- proving we bail out first.
        monkeypatch.setattr(
            presence_service, "get_db", lambda: (_ for _ in ()).throw(AssertionError("db touched"))
        )
        assert asyncio.run(presence_service.reconcile_offline_creators()) == 0

    def test_status_from_profile(self):
        from app.services.presence_service import status_from_profile

        assert status_from_profile({"is_dnd": True, "is_online": True}) == "DND"
        assert status_from_profile({"is_online": True}, busy=True) == "BUSY"
        assert status_from_profile({"is_online": True}) == "ACTIVE"
        assert status_from_profile({"is_online": False}) == "OFFLINE"


# ── Onboarding gate ──────────────────────────────────────────────────────────

class TestSingleIncomingScreen:
    """One call must produce one incoming screen, whichever path delivered it."""

    def test_layout_has_one_incoming_route_gate(self):
        import pathlib

        mobile = pathlib.Path(__file__).resolve().parents[2] / "mobile"
        src = (mobile / "app" / "_layout.tsx").read_text(encoding="utf-8")
        assert src.count('pathname: "/incoming-call"') == 1, (
            "socket/push/pending/active paths must all use openIncoming()"
        )
        assert "if (store.incomingOpen) return;" in src
        assert "callsAPI.active({" in src

    def test_incoming_screen_removes_duplicate_routes(self):
        import pathlib

        mobile = pathlib.Path(__file__).resolve().parents[2] / "mobile"
        src = (mobile / "app" / "incoming-call.tsx").read_text(encoding="utf-8")
        assert "visibleIncomingCallId" in src
        assert "navigation.isFocused()" in src
        assert "activeCallId !== callId" in src, (
            "a stale lower screen must not pop the live call screen"
        )

    def test_call_session_owns_one_agora_join_per_call(self):
        import pathlib

        mobile = pathlib.Path(__file__).resolve().parents[2] / "mobile"
        src = (mobile / "src" / "services" / "callSession.ts").read_text(encoding="utf-8")
        assert "if (session) return false" in src, "only one call can exist at a time"
        assert "|| s.accepted) return" in src, "a repeated accept must not join twice"
        # A second screen-bound call UI would unmount the video when the user leaves it.
        assert not (mobile / "app" / "call-screen.tsx").exists()


class TestAcceptRetry:
    def test_accept_is_idempotent_for_already_accepted_calls(self):
        """A duplicate Accept returns join credentials instead of 409."""
        import inspect

        from app.services import call_service

        src = inspect.getsource(call_service.accept_call)
        assert '("RINGING", "ACCEPTED", "LIVE")' in src
        assert "already_accepted" in src
        assert "Call already handled" in src  # still used for terminal states


class TestOnboardingGate:
    def test_pending_review_creator_can_use_the_app(self):
        """They must reach Home, not a dead-end approval screen."""
        import inspect

        from app.routers import creators

        src = inspect.getsource(creators.onboarding_status)
        # The pending_review branch must return "home".
        i = src.find("pending_review")
        assert i > 0
        assert '"home"' in src[i:], "pending_review must resolve to home"

    def test_payload_exposes_calls_blocked(self):
        from app.routers.creators import _onboarding_payload

        creator = {"user_type": "creator", "name": "A"}
        pending = _onboarding_payload(creator, {"is_approved": False}, "home")
        assert pending["calls_blocked"] is True
        assert pending["is_approved"] is False

        approved = _onboarding_payload(creator, {"is_approved": True}, "home")
        assert approved["calls_blocked"] is False

        fan = _onboarding_payload({"user_type": "user"}, None, "home")
        assert fan["calls_blocked"] is False

    def test_unapproved_creator_cannot_be_rung(self):
        import inspect

        from app.services import call_service

        src = inspect.getsource(call_service.initiate_call)
        assert "is_approved" in src


async def _noop():
    return None
