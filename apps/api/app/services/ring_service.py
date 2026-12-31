"""Knowing whether a ring reached the phone, and what to do when it did not.

The phone confirms every ring it receives. FCM only reports that it accepted a
message, and some phones (Xiaomi, Oppo, Vivo) drop it after that.
"""

from __future__ import annotations

import asyncio
import hmac
import logging
import uuid
from datetime import datetime, timezone

from fastapi import HTTPException

from app.core.config import get_settings
from app.core.database import get_db
from app.services import push_service

logger = logging.getLogger(__name__)

# Long enough for a sleeping phone to start the app and answer.
FALLBACK_AFTER_SECONDS = 5
# Time to lock the phone after tapping Test.
TEST_DELAY_SECONDS = 8

_tasks: set[asyncio.Task] = set()


def _spawn(coro) -> None:
    # asyncio only keeps weak references to tasks.
    task = asyncio.create_task(coro)
    _tasks.add(task)
    task.add_done_callback(_tasks.discard)


def _same(given, expected) -> bool:
    return bool(expected) and hmac.compare_digest(str(given or "").encode(), str(expected).encode())


def schedule_fallback(call_id: str) -> None:
    _spawn(_send_fallback(call_id))


async def _send_fallback(call_id: str) -> None:
    """Follow an unconfirmed ring with an ordinary notification.

    Android can show this kind without the app's own call code running. An app
    that does run turns it into the same call screen, never a second one.
    """
    try:
        await asyncio.sleep(FALLBACK_AFTER_SECONDS)
        db = get_db()
        call = await db.call_records.find_one({"call_id": call_id}, {"_id": 0})
        if not call or call.get("status") != "RINGING" or call.get("ring_received_at"):
            return
        token = await db.push_tokens.find_one({"user_id": call["receiver_id"]}, {"_id": 0})
        # Older apps never confirm, so silence from them means nothing.
        if not token or not token.get("ring_receipts"):
            return
        logger.warning("ring for %s not confirmed by the phone, sending a notification", call_id)
        remaining = get_settings().call_ring_timeout_seconds - FALLBACK_AFTER_SECONDS
        await push_service.send_to_user(
            db,
            call["receiver_id"],
            title=call.get("caller_name") or "Someone",
            body=f"Incoming {str(call.get('call_type', 'AUDIO')).lower()} call. Tap to answer.",
            data=ring_data(call, remaining),
            data_only=False,
            full_screen=True,
            channel_id="incoming_calls_v3",
            sound="sound_effect",
            ttl_seconds=remaining,
        )
    except Exception:
        logger.exception("ring fallback failed for %s", call_id)


def ring_data(call: dict, ring_seconds: int) -> dict:
    """The payload every ring push carries."""
    return {
        "type": "incoming_call",
        "call_id": call["call_id"],
        "caller_id": call.get("caller_id") or "",
        "caller_name": call.get("caller_name") or "Someone",
        "caller_picture": call.get("caller_picture") or "",
        "caller_user_type": call.get("caller_user_type") or "",
        "call_type": call.get("call_type") or "AUDIO",
        "channel_name": call.get("channel_name") or "",
        "decline_token": call.get("decline_token") or "",
        "route": "incoming-call",
        "api_base": get_settings().backend_url.rstrip("/") + "/api",
        "ring_seconds": ring_seconds,
    }


async def record_receipt(call_id: str, body: dict) -> dict:
    db = get_db()
    now = datetime.now(timezone.utc)
    seen = {"ring_received_at": now}
    if body.get("screen"):
        seen["ring_screen_at"] = now

    if call_id.startswith("test_"):
        row = await db.push_tokens.find_one({"test_ring.call_id": call_id}, {"_id": 0})
        if not row or not _same(body.get("decline_token"), row["test_ring"].get("token")):
            raise HTTPException(403, "Not authorized")
        await db.push_tokens.update_one(
            {"test_ring.call_id": call_id}, {"$set": {f"test_ring.{k}": v for k, v in seen.items()}}
        )
        return {"success": True}

    call = await db.call_records.find_one({"call_id": call_id}, {"_id": 0, "decline_token": 1})
    if not call or not _same(body.get("decline_token"), call.get("decline_token")):
        raise HTTPException(403, "Not authorized")
    await db.call_records.update_one({"call_id": call_id}, {"$set": seen})
    return {"success": True}


async def start_test(user: dict) -> dict:
    db = get_db()
    user_id = user["user_id"]
    if not await db.push_tokens.find_one({"user_id": user_id}, {"_id": 0, "user_id": 1}):
        raise HTTPException(409, "This phone is not registered for call alerts yet. Reopen the app and try again.")
    test = {"call_id": f"test_{uuid.uuid4().hex[:12]}", "token": uuid.uuid4().hex, "sent": None}
    await db.push_tokens.update_one({"user_id": user_id}, {"$set": {"test_ring": test}})
    _spawn(_send_test(user_id, test))
    return {"success": True, "delay_seconds": TEST_DELAY_SECONDS}


async def _send_test(user_id: str, test: dict) -> None:
    sent = False
    db = get_db()
    try:
        await asyncio.sleep(TEST_DELAY_SECONDS)
        call = {
            "call_id": test["call_id"],
            "caller_name": "Test call",
            "decline_token": test["token"],
        }
        sent = await push_service.send_to_user(
            db,
            user_id,
            title="Test call",
            body="Test call",
            data={**ring_data(call, 20), "test": "1"},
            data_only=True,
            ttl_seconds=20,
        )
    except Exception:
        logger.exception("test ring failed for %s", user_id)
    await db.push_tokens.update_one(
        {"test_ring.call_id": test["call_id"]}, {"$set": {"test_ring.sent": bool(sent)}}
    )


async def test_result(user_id: str) -> dict:
    row = await get_db().push_tokens.find_one({"user_id": user_id}, {"_id": 0, "test_ring": 1})
    test = (row or {}).get("test_ring") or {}
    return {
        "success": True,
        # False with no row left: FCM said the token is dead and it was removed.
        "sent": test.get("sent") if row else False,
        "received": bool(test.get("ring_received_at")),
        "screen": bool(test.get("ring_screen_at")),
    }
