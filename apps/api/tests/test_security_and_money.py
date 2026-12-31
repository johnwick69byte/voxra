"""The security rules and money rules, through the real routes.

Runs the whole API against an in-memory MongoDB, signed in as different people.
"""

import asyncio
import os
import sys
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import httpx
import pytest
from mongomock_motor import AsyncMongoMockClient

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.core import database, socket  # noqa: E402
from app.core.security import create_access_token  # noqa: E402
from app.main import app  # noqa: E402
from app.services import account_deletion_service, auth_service, call_service, push_service, wallet_service  # noqa: E402

NOW = datetime.now(timezone.utc)
RATE = 10.0


@pytest.fixture
def run(monkeypatch):
    """run(scenario) seeds a fresh database and calls scenario(world)."""
    events = []

    async def emit(user_id, event, payload):
        events.append((user_id, event))

    async def no_push(*args, **kwargs):
        return True

    monkeypatch.setattr(call_service, "emit_to_user", emit)
    monkeypatch.setattr(call_service, "emit_call", emit)
    monkeypatch.setattr(push_service, "send_push", no_push)

    def go(scenario):
        async def wrapped():
            db = AsyncMongoMockClient()["test"]
            monkeypatch.setattr(database, "_db", db)
            for collection, key in (
                ("transactions", "transaction_id"),
                ("platform_commissions", "commission_id"),
                ("users", "phone"),
            ):
                await db[collection].create_index(key, unique=True)
            await db.users.insert_many(
                [
                    {"user_id": "fan", "user_type": "user", "name": "Asha", "phone": "+919000000001"},
                    {"user_id": "creator", "user_type": "creator", "name": "Mira", "phone": "+919000000002", "username": "mira"},
                    {"user_id": "other", "user_type": "user", "name": "Omar", "phone": "+919000000003"},
                    {"user_id": "admin", "user_type": "admin", "name": "Admin", "phone": "+919000000004"},
                ]
            )
            await db.creator_profiles.insert_one(
                {
                    "user_id": "creator",
                    "is_approved": True,
                    "instant_call_enabled": True,
                    "audio_rate_per_minute": RATE,
                    "video_rate_per_minute": 20.0,
                    "upi_id": "mira@bank",
                    "bank_details": {"account_number": "1234567890"},
                    "verification_selfie_url": "https://img/selfie",
                }
            )
            await db.wallets.insert_many(
                [
                    {"user_id": "fan", "balance": 100.0, "earnings_balance": 0.0},
                    {"user_id": "creator", "balance": 0.0, "earnings_balance": 0.0},
                ]
            )
            await db.reviews.insert_one({"creator_id": "creator", "call_id": "old", "rating": 5})
            await db.follows.insert_one({"follower_id": "fan", "creator_id": "creator"})
            roles = {u["user_id"]: u["user_type"] for u in await db.users.find({}).to_list(10)}
            transport = httpx.ASGITransport(app=app)
            async with httpx.AsyncClient(transport=transport, base_url="http://t/api") as client:

                async def call(method, path, who, **kwargs):
                    headers = {"Authorization": f"Bearer {create_access_token(who, roles[who], admin=who == 'admin')}"}
                    return await client.request(method, path, headers=headers, **kwargs)

                async def wallet(who):
                    return await db.wallets.find_one({"user_id": who})

                async def add_call(call_id="c1", **fields):
                    await db.call_records.insert_one(
                        {
                            "call_id": call_id,
                            "caller_id": "fan",
                            "caller_name": "Asha",
                            "receiver_id": "creator",
                            "receiver_name": "Mira",
                            "channel_name": f"channel_{call_id}",
                            "rate_per_minute": RATE,
                            "status": "ACCEPTED",
                            "total_amount": 0.0,
                            "last_billed_minute": 0,
                            "created_at": datetime.now(timezone.utc),
                            **fields,
                        }
                    )

                world = SimpleNamespace(
                    db=db,
                    events=events,
                    client=client,
                    get=lambda path, who, **k: call("GET", path, who, **k),
                    post=lambda path, who, json=None: call("POST", path, who, json=json),
                    wallet=wallet,
                    add_call=add_call,
                )
                try:
                    await scenario(world)
                finally:
                    for tasks in (call_service._billing_tasks, call_service._timeout_tasks):
                        for task in tasks.values():
                            task.cancel()
                        tasks.clear()

        asyncio.run(wrapped())

    return go


# ── Private data ─────────────────────────────────────────────────────────────


@pytest.mark.parametrize("path", ["/creators/creator", "/creators/browse", "/following", "/follow/following"])
def test_creator_private_fields_are_not_sent_to_others(run, path):
    async def scenario(w):
        res = await w.get(path, "fan")
        assert res.status_code == 200
        assert "Mira" in res.text
        for secret in ("1234567890", "mira@bank", "selfie", "9000000002"):
            assert secret not in res.text

    run(scenario)


def test_creator_still_sees_own_payout_details(run):
    async def scenario(w):
        res = await w.get("/wallet/withdrawal/profile", "creator")
        assert res.json()["upi_id"] == "mira@bank"

    run(scenario)


# ── Identity ─────────────────────────────────────────────────────────────────


def test_nobody_can_sign_up_as_admin(run):
    async def scenario(w):
        res = await w.post("/auth/complete-profile", "other", {"name": "Omar", "user_type": "admin"})
        assert res.status_code == 422
        res = await w.client.post(
            "/auth/otp/verify", json={"phone": "9000000009", "otp": "7723", "user_type": "admin"}
        )
        assert res.status_code == 422
        assert (await w.db.users.count_documents({"user_type": "admin"})) == 1

    run(scenario)


def test_common_login_code_works_for_every_number(run):
    async def scenario(w):
        for phone in ("9000000001", "9000000009"):
            res = await w.client.post("/auth/otp/verify", json={"phone": phone, "otp": "7723"})
            assert res.status_code == 200, res.text

    run(scenario)


def test_sms_code_only_opens_the_phone_it_was_sent_to(run, monkeypatch):
    checked = []

    async def provider(*args, **kwargs):
        checked.append(args)
        return True

    monkeypatch.setattr(auth_service, "_validate_messagecentral_otp", provider)

    async def scenario(w):
        soon = NOW + timedelta(minutes=5)
        await w.db.otp_codes.insert_one(
            {"phone": "+919000000003", "verification_id": "mine", "provider": "messagecentral", "created_at": NOW, "expires_at": soon}
        )
        res = await w.client.post(
            "/auth/otp/verify", json={"phone": "9000000002", "otp": "1234", "verification_id": "mine"}
        )
        assert res.status_code == 400
        assert not checked

    run(scenario)


def test_socket_identity_comes_from_the_token(run, monkeypatch):
    rooms = []

    async def enter(sid, room):
        rooms.append(room)

    monkeypatch.setattr(socket.sio, "enter_room", enter)

    async def scenario(w):
        await w.add_call()
        try:
            assert (await socket.authenticate("s1", {"user_id": "creator"})) == {"ok": False}
            assert (await socket.authenticate("s1", {"token": "junk", "user_id": "creator"})) == {"ok": False}
            assert (await socket.join_call_room("s1", {"call_id": "c1"})) == {"ok": False}
            assert rooms == []

            outsider = create_access_token("other", "user")
            assert (await socket.authenticate("s1", {"token": outsider, "user_id": "creator"})) == {"ok": True}
            assert rooms == ["other"]
            assert (await socket.join_call_room("s1", {"call_id": "c1"})) == {"ok": False}

            await socket.authenticate("s2", {"token": create_access_token("fan", "user")})
            assert (await socket.join_call_room("s2", {"call_id": "c1"})) == {"ok": True}
            assert rooms == ["other", "fan", "call:c1"]
        finally:
            socket.sid_to_user_id.clear()

    run(scenario)


def test_media_key_is_only_for_people_in_the_call(run):
    async def scenario(w):
        await w.add_call(status="LIVE")
        body = {"channel_name": "channel_c1"}
        assert (await w.post("/agora/token", "other", body)).status_code == 403
        res = await w.post("/agora/token", "fan", body)
        assert res.status_code == 200 and res.json()["token"]
        await w.db.call_records.update_one({"call_id": "c1"}, {"$set": {"status": "ENDED"}})
        assert (await w.post("/agora/token", "fan", body)).status_code == 403

    run(scenario)


# ── Starting a call ──────────────────────────────────────────────────────────


@pytest.mark.parametrize("blocker,blocked", [("creator", "fan"), ("fan", "creator")])
def test_a_block_stops_calls_both_ways(run, blocker, blocked):
    async def scenario(w):
        await w.db.blocks.insert_one({"blocker_id": blocker, "blocked_id": blocked})
        res = await w.post("/calls/initiate", "fan", {"receiver_id": "creator", "call_type": "AUDIO"})
        assert res.status_code == 403
        assert w.events == []

    run(scenario)


@pytest.mark.parametrize("balance,expected", [(RATE - 0.01, 402), (RATE, 200)])
def test_caller_needs_one_full_minute(run, balance, expected):
    async def scenario(w):
        await w.db.wallets.update_one({"user_id": "fan"}, {"$set": {"balance": balance}})
        res = await w.post("/calls/initiate", "fan", {"receiver_id": "creator", "call_type": "AUDIO"})
        assert res.status_code == expected, res.text

    run(scenario)


def test_only_a_connected_call_can_be_reviewed(run):
    async def scenario(w):
        await w.add_call(status="RINGING", live_at=None)
        assert (await w.post("/calls/c1/review", "fan", {"rating": 1})).status_code == 400
        await w.db.call_records.update_one({"call_id": "c1"}, {"$set": {"status": "ENDED", "live_at": NOW}})
        assert (await w.post("/calls/c1/review", "fan", {"rating": 4})).status_code == 200

    run(scenario)


# ── Billing ──────────────────────────────────────────────────────────────────


def test_first_minute_is_charged_once_when_both_phones_start(run):
    async def scenario(w):
        await w.add_call()
        results = await asyncio.gather(
            w.post("/calls/c1/prepaid-start", "fan"), w.post("/calls/c1/prepaid-start", "creator")
        )
        assert [r.status_code for r in results] == [200, 200]
        assert (await w.wallet("fan"))["balance"] == 90
        assert (await w.wallet("creator"))["earnings_balance"] == 8.5
        assert (await w.db.call_records.find_one({"call_id": "c1"}))["total_amount"] == RATE

    run(scenario)


def test_first_minute_is_returned_if_the_call_ended_meanwhile(run, monkeypatch):
    real = wallet_service.atomic_debit

    async def scenario(w):
        await w.add_call()

        async def debit_then_hang_up(user_id, amount):
            result = await real(user_id, amount)
            await call_service.finalize_call("c1")
            return result

        monkeypatch.setattr(wallet_service, "atomic_debit", debit_then_hang_up)
        assert (await w.post("/calls/c1/prepaid-start", "fan")).status_code == 409
        assert (await w.wallet("fan"))["balance"] == 100
        assert (await w.wallet("creator"))["earnings_balance"] == 0
        assert (await w.db.call_records.find_one({"call_id": "c1"}))["status"] == "ENDED"

    run(scenario)


def live(minutes=1, last=None):
    return {
        "status": "LIVE",
        "live_at": NOW - timedelta(minutes=minutes),
        "total_amount": RATE * minutes,
        "last_billed_minute": minutes,
        "last_billing_time": last or NOW - timedelta(seconds=61),
    }


def test_minute_charged_while_the_call_ends_is_returned(run, monkeypatch):
    real = wallet_service.atomic_debit

    async def scenario(w):
        await w.add_call(**live())

        async def debit_then_hang_up(user_id, amount):
            result = await real(user_id, amount)
            await call_service.finalize_call("c1")
            return result

        monkeypatch.setattr(wallet_service, "atomic_debit", debit_then_hang_up)
        assert await call_service.bill_next_minute("c1") is False
        assert (await w.wallet("fan"))["balance"] == 100
        assert (await w.wallet("creator"))["earnings_balance"] == 8.5  # minute 1 only

    run(scenario)


def test_call_ends_fully_when_the_billing_timer_runs_out_of_money(run, monkeypatch):
    """The timer ends the call itself; it must not cancel its own work."""
    real_sleep = asyncio.sleep
    monkeypatch.setattr(call_service.asyncio, "sleep", lambda seconds: real_sleep(0))

    async def scenario(w):
        await w.db.wallets.update_one({"user_id": "fan"}, {"$set": {"balance": 0.0}})
        await w.add_call(**live())
        await call_service.start_billing_loop("c1")
        await asyncio.wait_for(call_service._billing_tasks["c1"], 5)
        call = await w.db.call_records.find_one({"call_id": "c1"})
        assert call["status"] == "ENDED_INSUFFICIENT_BALANCE"
        assert call["model_earnings"] == 8.5
        for person in ("fan", "creator"):
            assert (person, "call_ended_insufficient_balance") in w.events

    run(scenario)


def test_unanswered_ring_tells_both_phones(run, monkeypatch):
    real_sleep = asyncio.sleep
    monkeypatch.setattr(call_service.asyncio, "sleep", lambda seconds: real_sleep(0))

    async def scenario(w):
        await w.add_call(status="RINGING")
        await call_service.schedule_ring_timeout("c1", "creator", "fan")
        task = call_service._timeout_tasks["c1"]
        await asyncio.wait_for(asyncio.gather(task, return_exceptions=True), 5)
        assert ("fan", "call_missed") in w.events
        assert ("creator", "call_missed") in w.events

    run(scenario)


def test_two_hang_ups_settle_the_call_once(run):
    async def scenario(w):
        await w.add_call(**live(minutes=3))
        await asyncio.gather(w.post("/calls/c1/end", "fan"), w.post("/calls/c1/end", "creator"))
        assert (await w.wallet("creator"))["earnings_balance"] == 25.5
        assert await w.db.transactions.count_documents({"type": "CALL_DEBIT"}) == 1
        assert await w.db.platform_commissions.count_documents({}) == 3
        assert w.events.count(("fan", "call_ended")) == 1

    run(scenario)


def test_minutes_settled_before_this_release_are_not_paid_again(run):
    async def scenario(w):
        await w.add_call(**live())
        await w.db.transactions.insert_one({"transaction_id": "tx_c1_m1", "type": "CALL_CREDIT"})
        await w.db.platform_commissions.insert_one(
            {"commission_id": "pcom_random", "source_id": "c1", "type": "CALL_COMMISSION", "minute": 1, "amount": 1.5}
        )
        await call_service.settle_minute(
            await w.db.call_records.find_one({"call_id": "c1"}), minute=1, rate=RATE
        )
        assert (await w.wallet("creator"))["earnings_balance"] == 0
        assert await w.db.platform_commissions.count_documents({}) == 1

    run(scenario)


def test_live_calls_keep_billing_after_a_restart(run):
    async def scenario(w):
        await w.add_call("fresh", **live())
        await w.add_call("stale", **live(last=NOW - timedelta(minutes=10)))
        assert await call_service.resume_live_calls() == 1
        assert list(call_service._billing_tasks) == ["fresh"]
        await call_service.sweep_stuck_calls()
        assert (await w.db.call_records.find_one({"call_id": "fresh"}))["status"] == "LIVE"

    run(scenario)


# ── Withdrawals ──────────────────────────────────────────────────────────────


async def add_withdrawal(w, status="PENDING", **fields):
    await w.db.withdrawal_requests.insert_one(
        {"request_id": "w1", "user_id": "creator", "amount": 1000.0, "status": status, "created_at": NOW, **fields}
    )


@pytest.mark.parametrize("status", ["PENDING", "PAID"])
def test_failed_payout_is_refunded_once(run, status):
    async def scenario(w):
        await add_withdrawal(w, status)
        body = {"payment_error_remarks": "bank refused", "refund_amount": True}
        await asyncio.gather(
            *(w.post("/admin/withdrawals/w1/mark-error", "admin", body) for _ in range(2))
        )
        assert (await w.wallet("creator"))["earnings_balance"] == 1000
        assert (await w.db.withdrawal_requests.find_one({"request_id": "w1"}))["status"] == "FAILED"

    run(scenario)


def test_reject_and_paid_together_have_one_winner(run):
    async def scenario(w):
        await add_withdrawal(w)
        await asyncio.gather(
            w.post("/admin/withdrawals/w1/mark-paid", "admin"),
            w.post("/admin/withdrawals/w1/reject", "admin"),
        )
        status = (await w.db.withdrawal_requests.find_one({"request_id": "w1"}))["status"]
        refunded = (await w.wallet("creator"))["earnings_balance"]
        assert (status, refunded) in (("PAID", 0), ("REJECTED", 1000))

    run(scenario)


def test_reject_reopens_when_the_refund_fails(run, monkeypatch):
    async def broken(*args, **kwargs):
        raise RuntimeError("database down")

    async def scenario(w):
        await add_withdrawal(w)
        with monkeypatch.context() as m:
            m.setattr(wallet_service, "credit_earnings", broken)
            with pytest.raises(RuntimeError):
                await w.post("/admin/withdrawals/w1/reject", "admin")
        assert (await w.db.withdrawal_requests.find_one({"request_id": "w1"}))["status"] == "PENDING"
        await w.post("/admin/withdrawals/w1/reject", "admin")
        assert (await w.wallet("creator"))["earnings_balance"] == 1000

    run(scenario)


def test_approved_limit_lets_the_creator_withdraw_more(run):
    async def scenario(w):
        await w.db.wallets.update_one({"user_id": "creator"}, {"$set": {"earnings_balance": 50000.0}})
        ask = {
            "amount": 40000,
            "upi_id": "mira@bank",
            "bank_details": {
                "bank_name": "SBI",
                "account_number": "1234567890",
                "ifsc_code": "SBIN0001234",
                "account_holder_name": "Mira",
            },
        }
        assert (await w.post("/wallet/withdraw", "creator", ask)).status_code == 400
        res = await w.post(
            "/wallet/withdrawal/request-increase", "creator", {"requested_max_amount": 40000, "reason": "Busy month"}
        )
        assert res.status_code == 200, res.text
        request = await w.db.withdrawal_increase_requests.find_one({})
        path = f"/admin/withdrawals/increase-requests/{request['request_id']}"
        assert (await w.post(f"{path}/approve", "admin", {})).status_code == 200
        assert (await w.post(f"{path}/reject", "admin")).status_code == 409
        res = await w.post("/wallet/withdraw", "creator", ask)
        assert res.status_code == 200, res.text

    run(scenario)


# ── Admin figures ────────────────────────────────────────────────────────────


def test_admin_commission_figures(run):
    async def scenario(w):
        await w.add_call(**live(minutes=2))
        await call_service.finalize_call("c1")  # 2 × ₹1.50
        await add_withdrawal(w, "PAID", paid_at=NOW, platform_commission_amount=100.0)
        await w.db.transactions.insert_one(
            {"transaction_id": "r1", "user_id": "fan", "type": "RECHARGE", "amount": 500.0, "created_at": NOW}
        )
        dashboard = (await w.get("/admin/financial/dashboard", "admin")).text
        assert "103.0" in dashboard and "500.0" in dashboard
        overview = (await w.get("/admin/financial/overview", "admin")).text
        assert "103.0" in overview
        assert "103.0" in (await w.get("/admin/overview", "admin")).text
        chart = (await w.get("/admin/financial/analytics?period=month", "admin")).json()["analytics"]
        assert sum(row["commission"] for row in chart) == 103
        by_creator = (await w.get("/admin/financial/commissions", "admin")).text
        assert "Mira" in by_creator and '"total_calls":1' in by_creator

    run(scenario)


# ── Reports ──────────────────────────────────────────────────────────────────


def test_admin_can_see_and_resolve_reports(run):
    async def scenario(w):
        await w.post("/report-user", "fan", {"reported_user_id": "creator", "reason": "rude"})
        assert (await w.get("/admin/reports", "fan")).status_code == 401
        report = (await w.get("/admin/reports", "admin")).json()["reports"][0]
        assert report["status"] == "OPEN"
        assert (report["reported"]["name"], report["reporter"]["name"]) == ("Mira", "Asha")
        assert (await w.post(f"/admin/reports/{report['report_id']}/resolve", "admin")).status_code == 200
        assert (await w.get("/admin/reports", "admin")).json()["reports"][0]["status"] == "RESOLVED"

    run(scenario)


# ── Account deletion ─────────────────────────────────────────────────────────


async def add_history(w):
    await w.add_call("done", status="ENDED")
    await w.db.chat_messages.insert_many(
        [
            {"message_id": "m1", "sender_id": "creator", "text": "my number is 98"},
            {"message_id": "m2", "sender_id": "fan", "text": "hello"},
        ]
    )
    await w.db.transactions.insert_one({"transaction_id": "t1", "user_id": "creator", "amount": 5.0})


def test_account_deleted_in_the_app_is_erased_after_seven_days(run):
    async def scenario(w):
        await add_history(w)
        assert (await w.post("/auth/delete-account", "creator")).status_code == 200
        assert (await w.get("/auth/me", "creator")).status_code in (401, 403)
        assert await account_deletion_service.process_due() == 0
        assert await w.db.creator_profiles.count_documents({}) == 1

        await w.db.account_deletion_requests.update_many(
            {}, {"$set": {"scheduled_deletion_date": NOW - timedelta(minutes=1)}}
        )
        assert await account_deletion_service.process_due() == 1
        user = await w.db.users.find_one({"user_id": "creator"})
        assert (user["name"], user["phone"]) == ("Deleted user", "deleted_creator")
        assert "username" not in user
        assert await w.db.creator_profiles.count_documents({}) == 0
        assert (await w.db.chat_messages.find_one({"message_id": "m1"}))["text"] == "Message deleted"
        assert (await w.db.chat_messages.find_one({"message_id": "m2"}))["text"] == "hello"
        call = await w.db.call_records.find_one({"call_id": "done"})
        assert (call["receiver_name"], call["caller_name"]) == ("Deleted user", "Asha")
        assert await w.db.transactions.count_documents({"transaction_id": "t1"}) == 1
        assert await account_deletion_service.process_due() == 0

    run(scenario)


def test_website_request_waits_for_an_admin(run):
    async def scenario(w):
        res = await w.client.post(
            "/auth/request-account-deletion", json={"phone_number": "9000000002", "name": "Mira"}
        )
        assert res.status_code == 200, res.text
        await w.db.account_deletion_requests.update_many(
            {}, {"$set": {"scheduled_deletion_date": NOW - timedelta(days=1)}}
        )
        assert await account_deletion_service.process_due() == 0

        listed = (await w.get("/admin/deletion-requests", "admin")).json()["requests"]
        path = f"/admin/deletion-requests/{listed[0]['request_id']}"
        await add_withdrawal(w)
        assert (await w.post(f"{path}/approve", "admin")).status_code == 409
        await w.post("/admin/withdrawals/w1/mark-paid", "admin")
        assert (await w.post(f"{path}/approve", "fan")).status_code == 401
        assert (await w.post(f"{path}/approve", "admin")).status_code == 200
        assert (await w.db.users.find_one({"user_id": "creator"}))["deleted"] is True
        assert "phone_number" not in await w.db.account_deletion_requests.find_one({})

    run(scenario)


def test_admin_can_reject_a_website_request(run):
    async def scenario(w):
        await w.client.post(
            "/auth/request-account-deletion", json={"phone_number": "9000000002", "name": "Mira"}
        )
        request = await w.db.account_deletion_requests.find_one({})
        path = f"/admin/deletion-requests/{request['request_id']}"
        assert (await w.post(f"{path}/reject", "admin")).status_code == 200
        assert (await w.post(f"{path}/approve", "admin")).status_code == 409
        assert (await w.db.users.find_one({"user_id": "creator"}))["name"] == "Mira"

    run(scenario)
