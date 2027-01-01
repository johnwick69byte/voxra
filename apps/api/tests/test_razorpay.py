"""Razorpay next to PayQ: who gets it, the checkout routes, and the money rules.

Runs the real routes on an in-memory MongoDB. Only Razorpay's own API is faked.
"""

import asyncio
import hashlib
import hmac
import json
import os
import sys
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from urllib.parse import parse_qs, urlparse

import httpx
import pytest
from mongomock_motor import AsyncMongoMockClient
from razorpay.errors import BadRequestError, ServerError

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.core import database, rate_limit  # noqa: E402
from app.core.config import get_settings  # noqa: E402
from app.core.security import create_access_token  # noqa: E402
from app.main import app  # noqa: E402
from app.services import payment_service, payq_service, razorpay_service  # noqa: E402

SECRET = "key-secret"
TESTER = {"user_id": "tester", "user_type": "user", "name": "Asha </script>", "phone": "+919000000001"}
FAN = {"user_id": "fan", "user_type": "user", "name": "Omar", "phone": "+919000000002"}


class FakeRazorpay:
    """Razorpay's API, one order at a time."""

    def __init__(self):
        self.created, self.payments, self.captured, self.error = [], [], [], None

    def client(self):
        def create(data, **_):
            if self.error:
                raise self.error
            self.created.append(data)
            return {"id": f"order_{len(self.created)}", "amount": data["amount"]}

        def list_payments(order_id, **_):
            if self.error:
                raise self.error
            return {"items": self.payments}

        def capture(payment_id, amount, data, **_):
            self.captured.append((payment_id, amount, data["currency"]))
            return self.payment("captured", amount, payment_id)

        utility = REAL_CLIENT().utility
        return SimpleNamespace(
            order=SimpleNamespace(create=create, payments=list_payments),
            payment=SimpleNamespace(capture=capture),
            utility=utility,
        )

    @staticmethod
    def payment(status, amount=10000, payment_id="pay_1"):
        return {"id": payment_id, "status": status, "amount": amount, "currency": "INR"}


REAL_CLIENT = razorpay_service._client


@pytest.fixture
def run(monkeypatch):
    settings = get_settings()
    for name, value in {
        "payment_gateway": "payq",
        "razorpay_key_id": "rzp_live_abc",
        "razorpay_key_secret": SECRET,
        "razorpay_webhook_secret": "hook-secret",
        "razorpay_tester_phones": "+91 9000000001",
        "razorpay_credit_test_payments": False,
        "payq_user_token": "token",
        "backend_url": "https://api.test",
    }.items():
        monkeypatch.setattr(settings, name, value)
    monkeypatch.setattr(rate_limit, "_memory", {})

    async def quiet(*args, **kwargs):
        return None

    async def payq_create(**kwargs):
        return {"order_id": kwargs["order_id"], "payment_url": "https://payq.cc/pay/1"}

    monkeypatch.setattr(payment_service, "emit_to_user", quiet)
    monkeypatch.setattr(payq_service, "create_order", payq_create)
    gateway = FakeRazorpay()
    monkeypatch.setattr(razorpay_service, "_client", gateway.client)

    def go(scenario):
        async def wrapped():
            db = AsyncMongoMockClient()["test"]
            monkeypatch.setattr(database, "_db", db)
            await db.transactions.create_index("transaction_id", unique=True)
            await db.users.insert_many([dict(TESTER), dict(FAN)])
            transport = httpx.ASGITransport(app=app)
            async with httpx.AsyncClient(transport=transport, base_url="http://t/api/wallet") as client:

                async def start(who="tester", amount=100):
                    res = await client.post(
                        "/recharge/initiate",
                        json={"amount": amount},
                        headers={"Authorization": f"Bearer {create_access_token(who, 'user')}"},
                    )
                    return res.json()

                async def checkout(amount=100):
                    """Start a recharge and create its Razorpay order."""
                    url = (await start(amount=amount))["payment_url"]
                    link = {k: v[0] for k, v in parse_qs(urlparse(url).query).items()}
                    res = await client.post("/recharge/razorpay/create-order", json=link)
                    assert res.status_code == 200, res.text
                    return link, res.json()

                async def verify(link, order, signature=None):
                    signed = f"{order['order_id']}|pay_1".encode()
                    return await client.post(
                        "/recharge/razorpay/verify-payment",
                        json={
                            "order_id": link["order_id"],
                            "razorpay_order_id": order["order_id"],
                            "razorpay_payment_id": "pay_1",
                            "razorpay_signature": signature
                            or hmac.new(SECRET.encode(), signed, hashlib.sha256).hexdigest(),
                        },
                    )

                async def balance(who="tester"):
                    return ((await db.wallets.find_one({"user_id": who})) or {}).get("balance", 0)

                async def stored():
                    return await db.transactions.find_one({"metadata.gateway": "razorpay"})

                await scenario(
                    SimpleNamespace(
                        db=db, client=client, gateway=gateway, settings=settings, start=start,
                        checkout=checkout, verify=verify, balance=balance, stored=stored,
                    )
                )

        asyncio.run(wrapped())

    return go


# ── Which gateway ────────────────────────────────────────────────────────────


@pytest.mark.parametrize(
    "gateway,key,who,expected",
    [
        ("payq", "rzp_live_abc", "fan", "payq"),
        ("payq", "rzp_live_abc", "tester", "razorpay"),
        ("payq", "rzp_test_abc", "tester", "razorpay"),
        ("razorpay", "rzp_live_abc", "fan", "razorpay"),
        # Test keys must never reach ordinary users, whatever the switch says.
        ("razorpay", "rzp_test_abc", "fan", "payq"),
        ("razorpay", "", "tester", "payq"),
    ],
)
def test_gateway_choice(run, gateway, key, who, expected):
    async def scenario(w):
        w.settings.payment_gateway = gateway
        w.settings.razorpay_key_id = key
        data = await w.start(who)
        assert ("payq.cc" in data["payment_url"]) == (expected == "payq")
        tx = await w.db.transactions.find_one({})
        assert tx["metadata"]["gateway"] == expected

    run(scenario)


# ── Create order ─────────────────────────────────────────────────────────────


def test_create_order_uses_the_stored_amount_once(run):
    async def scenario(w):
        link, order = await w.checkout(amount=99)
        assert order == {"order_id": "order_1", "amount": 9900, "currency": "INR"}
        again = await w.client.post("/recharge/razorpay/create-order", json={**link, "amount": 1})
        assert again.json() == order
        assert len(w.gateway.created) == 1
        assert w.gateway.created[0]["receipt"] == link["order_id"]

    run(scenario)


@pytest.mark.parametrize(
    "error,status",
    [(BadRequestError("Authentication failed"), 401), (ServerError("down"), 500), (BadRequestError("bad"), 500)],
)
def test_create_order_errors(run, error, status):
    async def scenario(w):
        link = {k: v[0] for k, v in parse_qs(urlparse((await w.start())["payment_url"]).query).items()}
        w.gateway.error = error
        res = await w.client.post("/recharge/razorpay/create-order", json=link)
        assert res.status_code == status
        assert SECRET not in res.text

    run(scenario)


def test_amount_below_100_paise_is_refused(run):
    async def scenario(w):
        with pytest.raises(ValueError):
            await razorpay_service.create_order(order_id="o", amount=0.99)

    run(scenario)


def test_checkout_page(run):
    async def scenario(w):
        link = {k: v[0] for k, v in parse_qs(urlparse((await w.start())["payment_url"]).query).items()}
        page = await w.client.get("/recharge/razorpay/checkout", params=link)
        assert page.status_code == 200
        assert "checkout.razorpay.com/v1/checkout.js" in page.text
        assert "rzp_live_abc" in page.text and SECRET not in page.text
        assert "Asha </script>" not in page.text
        for path in ("checkout", "create-order"):
            bad = {**link, "sig": "0" * 64}
            method = {"checkout": ("GET", {"params": bad}), "create-order": ("POST", {"json": bad})}[path]
            res = await w.client.request(method[0], f"/recharge/razorpay/{path}", **method[1])
            assert res.status_code == 403

    run(scenario)


def test_old_checkout_page_cannot_start_a_payment(run):
    async def scenario(w):
        link = {k: v[0] for k, v in parse_qs(urlparse((await w.start())["payment_url"]).query).items()}
        await w.db.transactions.update_one(
            {}, {"$set": {"created_at": datetime.now(timezone.utc) - timedelta(minutes=31)}}
        )
        res = await w.client.post("/recharge/razorpay/create-order", json=link)
        assert res.status_code == 400 and not w.gateway.created

    run(scenario)


# ── Verify ───────────────────────────────────────────────────────────────────


def test_paid_order_is_credited_once(run):
    async def scenario(w):
        link, order = await w.checkout()
        w.gateway.payments = [w.gateway.payment("failed", payment_id="pay_0"), w.gateway.payment("captured")]
        for _ in range(2):
            res = await w.verify(link, order)
            assert res.json() == {"success": True, "status": "SUCCESS"}
        page = await w.client.get("/recharge/return", params={"order_id": link["order_id"]})
        assert "Payment successful" in page.text and "₹94.00 was added" in page.text
        assert await w.balance() == 94.0
        tx = await w.stored()
        assert tx["type"] == "RECHARGE" and tx["metadata"]["utr"] == "pay_1"
        assert tx["metadata"]["razorpay_order_id"] == "order_1"
        commission = await w.db.platform_commissions.find_one({})
        assert commission["metadata"]["gateway"] == "razorpay" and commission["amount"] == 6.0

    run(scenario)


def test_bad_signature_changes_nothing(run):
    async def scenario(w):
        link, order = await w.checkout()
        w.gateway.payments = [w.gateway.payment("captured")]
        for signature in ("0" * 64, "é"):
            assert (await w.verify(link, order, signature)).status_code == 400
        assert await w.balance() == 0
        assert (await w.stored())["metadata"]["status"] == "PENDING"

    run(scenario)


@pytest.mark.parametrize("missing", ["razorpay_payment_id", "razorpay_order_id", "razorpay_signature"])
def test_missing_fields(run, missing):
    async def scenario(w):
        body = {"order_id": "o", "razorpay_payment_id": "p", "razorpay_order_id": "r", "razorpay_signature": "s"}
        del body[missing]
        assert (await w.client.post("/recharge/razorpay/verify-payment", json=body)).status_code == 400

    run(scenario)


def test_authorized_payment_is_captured_then_credited(run):
    async def scenario(w):
        link, order = await w.checkout()
        w.gateway.payments = [w.gateway.payment("authorized")]
        assert (await w.verify(link, order)).json()["status"] == "SUCCESS"
        assert w.gateway.captured == [("pay_1", 10000, "INR")]
        assert await w.balance() == 94.0

    run(scenario)


def test_wrong_amount_goes_to_review(run):
    async def scenario(w):
        link, order = await w.checkout()
        w.gateway.payments = [w.gateway.payment("captured", amount=100)]
        assert (await w.verify(link, order)).json()["status"] == "REVIEW"
        assert await w.balance() == 0

    run(scenario)


def test_razorpay_outage_keeps_the_order(run):
    async def scenario(w):
        link, order = await w.checkout()
        w.gateway.error = ServerError("down")
        assert (await w.verify(link, order)).json()["status"] == "PENDING"
        w.gateway.error = None
        w.gateway.payments = [w.gateway.payment("captured")]
        assert (await w.verify(link, order)).json()["status"] == "SUCCESS"

    run(scenario)


# ── Payments that finish without the browser ─────────────────────────────────


def test_cancelled_then_paid_late_is_still_credited(run):
    async def scenario(w):
        link, _ = await w.checkout()
        w.gateway.payments = [w.gateway.payment("failed")]
        page = await w.client.get("/recharge/return", params={"order_id": link["order_id"]})
        assert "Payment failed" in page.text
        w.gateway.payments = [w.gateway.payment("created")]
        page = await w.client.get("/recharge/return", params={"order_id": link["order_id"]})
        assert "Payment processing" in page.text
        w.gateway.payments = [w.gateway.payment("captured")]
        await w.db.transactions.update_one(
            {}, {"$set": {"created_at": datetime.now(timezone.utc) - timedelta(minutes=15)}}
        )
        assert await payment_service.reconcile_pending_orders() == 1
        assert await w.balance() == 94.0

    run(scenario)


def test_webhook(run):
    async def scenario(w):
        await w.checkout()
        w.gateway.payments = [w.gateway.payment("captured")]

        async def send(order_id, secret="hook-secret"):
            raw = json.dumps({"payload": {"payment": {"entity": {"order_id": order_id}}}}).encode()
            signature = hmac.new(secret.encode(), raw, hashlib.sha256).hexdigest()
            return await w.client.post(
                "/recharge/razorpay/webhook", content=raw, headers={"X-Razorpay-Signature": signature}
            )

        assert (await send("order_1", "wrong")).status_code == 401
        assert await w.balance() == 0
        assert (await send("order_unknown")).json()["status"] == "IGNORED"
        assert (await send("order_1")).json()["status"] == "SUCCESS"
        assert await w.balance() == 94.0

    run(scenario)


# ── Test keys ────────────────────────────────────────────────────────────────


@pytest.mark.parametrize("credit,balance", [(False, 0), (True, 94.0)])
def test_test_payments_reach_the_wallet_only_when_allowed(run, credit, balance):
    async def scenario(w):
        w.settings.razorpay_key_id = "rzp_test_abc"
        w.settings.razorpay_credit_test_payments = credit
        link, order = await w.checkout()
        w.gateway.payments = [w.gateway.payment("captured")]
        for _ in range(2):
            assert (await w.verify(link, order)).json()["status"] == "SUCCESS"
        page = await w.client.get("/recharge/return", params={"order_id": link["order_id"]})
        assert ("Test payment successful" in page.text) is not credit
        assert await w.balance() == balance

    run(scenario)


def test_test_orders_end_when_live_keys_arrive(run):
    async def scenario(w):
        w.settings.razorpay_key_id = "rzp_test_abc"
        link, _ = await w.checkout()
        w.settings.razorpay_key_id = "rzp_live_abc"
        result = await payment_service.verify_with_gateway(link["order_id"])
        assert result["status"] == "FAILED"
        assert (await w.stored())["metadata"]["status"] == "FAILED"

    run(scenario)
