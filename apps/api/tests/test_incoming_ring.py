"""Behaviour of a ring from start to finish, against an in-memory database.

The interesting cases are the ones where two things happen at once: accept,
decline, cancel and the timeout can all reach the server together, and only one
of them may decide what the two phones show.

Run:  python -m pytest tests -q
"""

import asyncio
import os
import sys
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.services import (  # noqa: E402
    call_service,
    presence_service,
    push_service,
    ring_service,
    wallet_service,
)

FAN = {"user_id": "fan", "name": "Asha", "user_type": "user"}
CREATOR = {"user_id": "creator", "name": "Mira", "user_type": "creator"}


def matches(doc, query):
    for key, want in query.items():
        have = doc.get(key)
        if isinstance(want, dict):
            if "$in" in want and have not in want["$in"]:
                return False
            if "$ne" in want and have == want["$ne"]:
                return False
        elif have != want:
            return False
    return True


class Collection:
    def __init__(self, *docs):
        self.docs = [dict(d) for d in docs]

    async def find_one(self, query, projection=None, **kwargs):
        return next((dict(d) for d in self.docs if matches(d, query)), None)

    def find(self, query, projection=None):
        rows = [dict(d) for d in self.docs if matches(d, query)]

        async def to_list(n):
            return rows[:n]

        return SimpleNamespace(to_list=to_list)

    async def insert_one(self, doc):
        self.docs.append(dict(doc))

    async def update_one(self, query, update, upsert=False):
        for doc in self.docs:
            if matches(doc, query):
                doc.update(update.get("$set", {}))
                return SimpleNamespace(modified_count=1)
        if upsert:
            self.docs.append({**query, **update.get("$set", {})})
        return SimpleNamespace(modified_count=0)

    async def find_one_and_update(self, query, update, **kwargs):
        result = await self.update_one(query, update)
        if not result.modified_count:
            return None
        return await self.find_one({"call_id": query["call_id"]})

    async def delete_one(self, query):
        for doc in self.docs:
            if matches(doc, query):
                self.docs.remove(doc)
                return

    async def delete_many(self, query):
        self.docs = [d for d in self.docs if not matches(d, query)]


@pytest.fixture
def world(monkeypatch):
    db = SimpleNamespace(
        users=Collection(FAN, CREATOR),
        creator_profiles=Collection(
            {"user_id": "creator", "is_approved": True, "audio_rate_per_minute": 10}
        ),
        call_records=Collection(),
        push_tokens=Collection(
            {"user_id": "creator", "device_push_token": "tok", "platform": "android"}
        ),
        transactions=Collection(),
        blocks=Collection(),
    )
    w = SimpleNamespace(db=db, events=[], pushes=[])

    async def emit(user_id, event, payload):
        w.events.append((user_id, event))

    async def push(token, **kwargs):
        w.pushes.append(kwargs)
        return True

    async def wallet(user_id):
        return {"balance": 500}

    monkeypatch.setattr(call_service, "get_db", lambda: db)
    monkeypatch.setattr(presence_service, "get_db", lambda: db)
    monkeypatch.setattr(ring_service, "get_db", lambda: db)
    monkeypatch.setattr(ring_service, "FALLBACK_AFTER_SECONDS", 0)
    monkeypatch.setattr(ring_service, "TEST_DELAY_SECONDS", 0)
    monkeypatch.setattr(call_service, "get_redis", lambda: None)
    monkeypatch.setattr(presence_service, "get_redis", lambda: None)
    monkeypatch.setattr(call_service, "emit_to_user", emit)
    monkeypatch.setattr(call_service, "emit_call", emit)
    monkeypatch.setattr(push_service, "send_push", push)
    monkeypatch.setattr(wallet_service, "get_wallet", wallet)
    monkeypatch.setattr(
        call_service.agora_service, "build_rtc_token", lambda channel, uid: {"token": "t", "uid": uid}
    )
    return w


def status(w):
    return w.db.call_records.docs[0]["status"]


async def ring(caller=FAN):
    return await call_service.initiate_call(caller=caller, receiver_id="creator", call_type="AUDIO")


def stop_timers():
    for task in call_service._timeout_tasks.values():
        task.cancel()
    call_service._timeout_tasks.clear()


def run(scenario):
    async def wrapped():
        try:
            return await scenario()
        finally:
            stop_timers()

    return asyncio.run(wrapped())


def lose_race_to(w, monkeypatch, winning_status):
    """The next status write finds that another request has just won."""
    real = call_service._finish_ring

    async def beaten(call_id, wanted):
        w.db.call_records.docs[0]["status"] = winning_status
        return await real(call_id, wanted)

    monkeypatch.setattr(call_service, "_finish_ring", beaten)


# ── Who gets rung ────────────────────────────────────────────────────────────

def test_available_creator_is_rung_on_socket_and_push(world):
    run(ring)
    assert ("creator", "incoming_call") in world.events
    data = world.pushes[0]["data"]
    assert data["type"] == "incoming_call"
    assert data["caller_name"] == "Asha"
    assert data["decline_token"]
    assert world.pushes[0]["data_only"] is True
    assert data["ring_seconds"] == world.pushes[0]["ttl_seconds"]


def test_dnd_creator_is_never_rung(world):
    world.db.creator_profiles.docs[0]["is_dnd"] = True
    with pytest.raises(HTTPException) as error:
        run(ring)
    assert error.value.status_code == 403
    assert not world.events and not world.pushes and not world.db.call_records.docs


def test_creator_on_an_outgoing_call_is_busy(world):
    world.db.call_records.docs.append(
        {"call_id": "other", "caller_id": "creator", "receiver_id": "x", "status": "LIVE"}
    )
    with pytest.raises(HTTPException) as error:
        run(ring)
    assert error.value.status_code == 409
    assert not world.pushes


def test_push_failure_does_not_fail_a_call_already_ringing(world, monkeypatch):
    async def broken(*args, **kwargs):
        raise RuntimeError("fcm down")

    monkeypatch.setattr(push_service, "send_to_user", broken)
    assert run(ring)["status"] == "RINGING"
    assert ("creator", "incoming_call") in world.events


def test_slow_push_is_bounded(world, monkeypatch):
    async def hang(*args, **kwargs):
        await asyncio.sleep(30)

    monkeypatch.setattr(push_service, "send_to_user", hang)
    monkeypatch.setattr(call_service, "RING_PUSH_TIMEOUT_SECONDS", 0.05)
    assert run(ring)["status"] == "RINGING"


# ── How a ring ends ──────────────────────────────────────────────────────────

def test_decline_from_the_lock_screen(world):
    async def scenario():
        call = await ring()
        token = world.db.call_records.docs[0]["decline_token"]
        await call_service.reject_call(call_id=call["call_id"], decline_token=token)

    run(scenario)
    assert status(world) == "REJECTED"
    assert ("fan", "call_rejected") in world.events
    assert world.pushes[-1]["data"]["type"] == "call_cancel"


def test_cancel_push_outlives_the_ring_push(world):
    async def scenario():
        call = await ring()
        await call_service.cancel_call(call_id=call["call_id"], user=FAN)

    run(scenario)
    ring_push, cancel_push = world.pushes
    assert cancel_push["data"]["type"] == "call_cancel"
    assert cancel_push["ttl_seconds"] > ring_push["ttl_seconds"]


@pytest.mark.parametrize("late", ["timeout", "decline"])
def test_late_timeout_or_decline_cannot_hang_up_an_accepted_call(world, monkeypatch, late):
    async def scenario():
        call = await ring()
        lose_race_to(world, monkeypatch, "ACCEPTED")
        world.events.clear()
        if late == "timeout":
            await call_service.miss_call(call["call_id"])
        else:
            await call_service.reject_call(call_id=call["call_id"], user=CREATOR)

    run(scenario)
    assert status(world) == "ACCEPTED"
    assert world.events == []


def test_cancel_that_loses_to_accept_ends_the_call_for_both(world, monkeypatch):
    async def scenario():
        call = await ring()
        await call_service.accept_call(call_id=call["call_id"], user=CREATOR)
        await call_service.cancel_call(call_id=call["call_id"], user=FAN)

    run(scenario)
    assert status(world) == "ENDED"
    assert ("creator", "call_ended") in world.events


def test_accept_after_the_caller_cancelled_is_refused(world):
    async def scenario():
        call = await ring()
        await call_service.cancel_call(call_id=call["call_id"], user=FAN)
        await call_service.accept_call(call_id=call["call_id"], user=CREATOR)

    with pytest.raises(HTTPException) as error:
        run(scenario)
    assert error.value.status_code == 409


# ── Which phone rings ────────────────────────────────────────────────────────

def test_a_phone_rings_only_for_the_account_signed_in_on_it(world, monkeypatch):
    from app.models.schemas import PushTokenRequest
    from app.routers import creators

    monkeypatch.setattr(creators, "get_db", lambda: world.db)

    async def switch_account():
        await creators.register_push(PushTokenRequest(device_push_token="tok"), user=FAN)

    asyncio.run(switch_account())
    assert [d["user_id"] for d in world.db.push_tokens.docs] == ["fan"]

    asyncio.run(creators.unregister_push(user=FAN))
    assert world.db.push_tokens.docs == []


# ── When the phone does not confirm the ring ─────────────────────────────────

async def ring_then(world, before_fallback=None):
    """Ring, do something, then let the scheduled fallback run."""
    call = await ring()
    if before_fallback:
        await before_fallback(call["call_id"], world.db.call_records.docs[0]["decline_token"])
    await asyncio.gather(*ring_service._tasks)
    return world.pushes[1:]


def confirming_app(world):
    world.db.push_tokens.docs[0]["ring_receipts"] = True


def test_unconfirmed_ring_is_followed_by_an_ordinary_notification(world):
    confirming_app(world)
    (backup,) = run(lambda: ring_then(world))
    assert backup["data_only"] is False
    assert backup["title"] == "Asha"
    first = world.pushes[0]["data"]
    assert {**backup["data"], "ring_seconds": 0} == {**first, "ring_seconds": 0}


def test_confirmed_ring_has_no_backup(world):
    confirming_app(world)

    async def confirm(call_id, token):
        await ring_service.record_receipt(call_id, {"decline_token": token})

    assert run(lambda: ring_then(world, confirm)) == []


def test_ended_ring_has_no_backup(world):
    confirming_app(world)

    async def cancel(call_id, token):
        await call_service.cancel_call(call_id=call_id, user=FAN)

    later = run(lambda: ring_then(world, cancel))
    assert [p["data"]["type"] for p in later] == ["call_cancel"]


def test_older_app_that_never_confirms_has_no_backup(world):
    assert run(lambda: ring_then(world)) == []


@pytest.mark.parametrize("token", ["wrong", "", None])
def test_receipt_needs_the_calls_own_token(world, token):
    async def forge(call_id, _):
        await ring_service.record_receipt(call_id, {"decline_token": token})

    with pytest.raises(HTTPException) as error:
        run(lambda: ring_then(world, forge))
    assert error.value.status_code == 403


def test_test_ring_reports_how_far_it_got(world):
    from mongomock_motor import AsyncMongoMockClient

    world.db.push_tokens = AsyncMongoMockClient().db.push_tokens

    async def scenario():
        with pytest.raises(HTTPException):
            await ring_service.start_test(CREATOR)
        await world.db.push_tokens.insert_one({"user_id": "creator", "device_push_token": "tok"})
        await ring_service.start_test(CREATOR)
        await asyncio.gather(*ring_service._tasks)
        steps = [await ring_service.test_result("creator")]
        data = world.pushes[0]["data"]
        for screen in (False, True):
            await ring_service.record_receipt(
                data["call_id"], {"decline_token": data["decline_token"], "screen": screen}
            )
            steps.append(await ring_service.test_result("creator"))
        return [(s["sent"], s["received"], s["screen"]) for s in steps]

    assert run(scenario) == [(True, False, False), (True, True, False), (True, True, True)]
    assert world.pushes[0]["data"]["test"] == "1"
    assert world.db.call_records.docs == []
