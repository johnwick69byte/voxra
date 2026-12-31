"""Erase the personal data of deleted accounts.

Two ways in:

* Delete account in the app. The person is signed in, so the account closes at
  once and its data is erased automatically seven days later.
* The public web form. It only asks for a phone number and a name, which other
  people may know, so an admin has to approve it before anything is erased.

Calls and wallet transactions stay for accounting, without the person's name or
picture. A creator with an unpaid withdrawal is kept until it is settled.
"""

from __future__ import annotations

import logging
import uuid
from datetime import datetime, timedelta, timezone

from fastapi import HTTPException

from app.core.database import get_db

logger = logging.getLogger(__name__)

DELETION_DELAY = timedelta(days=7)
DELETED_NAME = "Deleted user"


def _now() -> datetime:
    return datetime.now(timezone.utc)


async def schedule_own_deletion(user: dict) -> None:
    db = get_db()
    user_id = user["user_id"]
    now = _now()
    await db.account_deletion_requests.insert_one(
        {
            "request_id": f"del_req_{uuid.uuid4().hex[:12]}",
            "user_id": user_id,
            "source": "app",
            "status": "PENDING",
            "created_at": now,
            "scheduled_deletion_date": now + DELETION_DELAY,
        }
    )
    await db.users.update_one(
        {"user_id": user_id},
        {"$set": {"is_suspended": True, "deleted": True, "phone": f"deleted_{user_id}"}},
    )
    await db.creator_profiles.update_one(
        {"user_id": user_id}, {"$set": {"is_approved": False, "is_online": False}}
    )
    await db.push_tokens.delete_many({"user_id": user_id})


async def _has_pending_withdrawal(db, user_id: str) -> bool:
    return bool(
        await db.withdrawal_requests.find_one(
            {"user_id": user_id, "status": "PENDING"}, {"_id": 0, "request_id": 1}
        )
    )


async def erase_account(user_id: str) -> None:
    """Remove personal data. Safe to run again after a partial failure."""
    db = get_db()
    await db.users.update_one(
        {"user_id": user_id},
        {
            "$set": {
                "is_suspended": True,
                "deleted": True,
                "name": DELETED_NAME,
                "phone": f"deleted_{user_id}",
                "picture": None,
            },
            "$unset": {"username": "", "email": "", "model_referrals": ""},
        },
    )
    await db.creator_profiles.delete_many({"user_id": user_id})
    await db.verification_requests.delete_many({"user_id": user_id})
    await db.push_tokens.delete_many({"user_id": user_id})
    await db.notifications.delete_many({"user_id": user_id})
    await db.support_messages.delete_many({"user_id": user_id})
    await db.follows.delete_many({"$or": [{"follower_id": user_id}, {"creator_id": user_id}]})
    await db.reviews.update_many({"user_id": user_id}, {"$set": {"comment": None}})

    await db.chat_messages.update_many(
        {"sender_id": user_id}, {"$set": {"text": "Message deleted"}}
    )
    await db.chat_conversations.update_many(
        {"last_sender_id": user_id}, {"$set": {"last_message": "Message deleted"}}
    )
    await db.call_records.update_many(
        {"caller_id": user_id}, {"$set": {"caller_name": DELETED_NAME, "caller_picture": ""}}
    )
    await db.call_records.update_many(
        {"receiver_id": user_id}, {"$set": {"receiver_name": DELETED_NAME}}
    )


async def _complete(db, request: dict, by: str) -> None:
    await erase_account(request["user_id"])
    await db.account_deletion_requests.update_many(
        {"user_id": request["user_id"], "status": "PENDING"},
        {
            "$set": {"status": "COMPLETED", "processed_at": _now(), "processed_by": by},
            "$unset": {
                "name": "",
                "phone_number": "",
                "social_profile_link": "",
            },
        },
    )


async def approve(request_id: str, admin_id: str) -> str:
    """Erase the account behind a request. Returns the user id."""
    db = get_db()
    request = await db.account_deletion_requests.find_one({"request_id": request_id}, {"_id": 0})
    if not request:
        raise HTTPException(404, "Request not found")
    if request.get("status") != "PENDING":
        raise HTTPException(409, "This request was already handled")
    if await _has_pending_withdrawal(db, request["user_id"]):
        raise HTTPException(409, "Pay or reject this creator's pending withdrawal first")
    await _complete(db, request, admin_id)
    return request["user_id"]


async def reject(request_id: str, admin_id: str) -> None:
    result = await get_db().account_deletion_requests.update_one(
        # An account closed from inside the app cannot be reopened, so its
        # erasure is not rejectable either.
        {"request_id": request_id, "status": "PENDING", "source": {"$ne": "app"}},
        {"$set": {"status": "REJECTED", "processed_at": _now(), "processed_by": admin_id}},
    )
    if not result.matched_count:
        raise HTTPException(409, "This request can't be rejected")


async def process_due() -> int:
    """Erase accounts that their owners closed in the app seven days ago."""
    db = get_db()
    due = await db.account_deletion_requests.find(
        {
            "status": "PENDING",
            "source": "app",
            "scheduled_deletion_date": {"$lte": _now()},
        },
        {"_id": 0},
    ).to_list(50)
    done = 0
    for request in due:
        try:
            if await _has_pending_withdrawal(db, request["user_id"]):
                continue
            await _complete(db, request, "system")
            done += 1
        except Exception:
            logger.exception("account deletion failed for %s", request.get("user_id"))
    if done:
        logger.info("Erased %s deleted accounts", done)
    return done
