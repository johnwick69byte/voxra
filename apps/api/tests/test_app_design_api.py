"""Call history pictures and the creator's daily summary."""

import asyncio
import os
import sys
from datetime import datetime, timedelta, timezone

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.routers import calls as calls_router
from app.routers import earnings as earnings_router


def _match(doc, query):
    for key, want in query.items():
        if key == "$or":
            if not any(_match(doc, q) for q in want):
                return False
        elif isinstance(want, dict):
            if "$in" in want and doc.get(key) not in want["$in"]:
                return False
            if "$gte" in want and not doc[key] >= want["$gte"]:
                return False
        elif doc.get(key) != want:
            return False
    return True


class Cursor:
    def __init__(self, rows):
        self.rows = rows

    def sort(self, *_):
        return self

    def limit(self, *_):
        return self

    async def to_list(self, _):
        return [dict(r) for r in self.rows]

    async def __aiter__(self):
        for r in self.rows:
            yield r


class Collection:
    def __init__(self, rows):
        self.rows = rows

    def find(self, query, *_):
        return Cursor([r for r in self.rows if _match(r, query)])

    async def count_documents(self, query):
        return len([r for r in self.rows if _match(r, query)])

    def aggregate(self, pipeline):
        rows = [r for r in self.rows if _match(r, pipeline[0]["$match"])]
        return Cursor([{"_id": None, "total": sum(r["amount"] for r in rows)}] if rows else [])


class DB:
    def __init__(self, **collections):
        for name in ("call_records", "users", "creator_profiles", "transactions"):
            setattr(self, name, Collection(collections.get(name, [])))


def test_history_shows_the_gallery_photo_then_the_account_photo(monkeypatch):
    db = DB(
        call_records=[
            {"call_id": "c1", "caller_id": "fan", "receiver_id": "maya"},
            {"call_id": "c2", "caller_id": "fan", "receiver_id": "zoe"},
            {"call_id": "c3", "caller_id": "fan", "receiver_id": "gone"},
        ],
        users=[
            {"user_id": "maya", "name": "Maya", "picture": "old.jpg"},
            {"user_id": "zoe", "name": "Zoe", "picture": "zoe.jpg"},
        ],
        creator_profiles=[
            {"user_id": "maya", "images": ["one.jpg", "two.jpg"]},
            {"user_id": "zoe", "images": []},
        ],
    )
    monkeypatch.setattr(calls_router, "get_db", lambda: db)
    calls = asyncio.run(calls_router.history(user={"user_id": "fan"}))["calls"]
    assert [c["peer_picture"] for c in calls] == ["one.jpg", "zoe.jpg", None]


def test_today_starts_at_local_midnight(monkeypatch):
    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            # 01:30 on the 2nd in India, still the 1st in UTC.
            return datetime(2026, 5, 1, 20, 0, tzinfo=timezone.utc)

    monkeypatch.setattr(earnings_router, "datetime", Clock)
    midnight = datetime(2026, 5, 1, 18, 30, tzinfo=timezone.utc)
    before, after = midnight - timedelta(minutes=1), midnight + timedelta(minutes=1)

    def call(status, when, receiver="maya"):
        return {"receiver_id": receiver, "status": status, "created_at": when}

    def tx(kind, amount, when):
        return {"user_id": "maya", "type": kind, "amount": amount, "created_at": when}

    db = DB(
        transactions=[
            tx("CALL_CREDIT", 40.25, after),
            tx("GIFT_CREDIT", 10, after),
            tx("CHAT_CREDIT", 0.85, after),
            tx("CALL_CREDIT", 500, before),
            tx("WITHDRAW_HOLD", 900, after),
        ],
        call_records=[
            call("ENDED", after),
            call("ENDED_DISCONNECT", after),
            call("MISSED", after),
            call("CANCELLED", after),
            call("REJECTED", after),
            call("ENDED", before),
            call("ENDED", after, receiver="zoe"),
        ],
    )
    monkeypatch.setattr(earnings_router, "get_db", lambda: db)
    res = asyncio.run(earnings_router.earnings_today(330, user={"user_id": "maya"}))
    assert (res["earnings"], res["calls_taken"], res["calls_missed"]) == (51.1, 2, 2)
