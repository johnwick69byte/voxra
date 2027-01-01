"""Razorpay Standard Checkout adapter.

Runs next to PayQ. ``enabled_for`` decides which gateway a new recharge uses;
after that every order stays with the gateway that created it.

``get_order_status`` answers in the same shape as ``payq_service`` so both
gateways share one settlement path in ``payment_service``.
"""

from __future__ import annotations

import asyncio
import hashlib
import hmac
import logging
from decimal import Decimal
from typing import Any, Dict, List

import razorpay
import requests
from razorpay.errors import BadRequestError, GatewayError, ServerError, SignatureVerificationError

from app.core.config import get_settings
from app.services import payq_service

logger = logging.getLogger(__name__)

CHECKOUT_SCRIPT = "https://checkout.razorpay.com/v1/checkout.js"
MIN_AMOUNT_PAISE = 100
_TIMEOUT_SECONDS = 20


class RazorpayError(RuntimeError):
    """Raised when Razorpay rejects a request or cannot be reached."""


class RazorpayAuthError(RazorpayError):
    """Raised when Razorpay does not accept the API keys."""


def configured() -> bool:
    settings = get_settings()
    return bool(settings.razorpay_key_id.strip() and settings.razorpay_key_secret.strip())


def webhook_configured() -> bool:
    return bool(get_settings().razorpay_webhook_secret.strip())


def key_id() -> str:
    """The public key. Safe to show in the browser; the secret never is."""
    return get_settings().razorpay_key_id.strip()


def mode() -> str:
    return "live" if key_id().startswith("rzp_live_") else "test"


def enabled_for(user: dict) -> bool:
    """Should this person's next recharge go through Razorpay?

    Testers always use it. Everyone else does only once PAYMENT_GATEWAY says
    so, and never with test keys, because those payments move no real money.
    """
    if not configured():
        return False
    settings = get_settings()
    try:
        phone = payq_service.normalize_mobile(user.get("phone"))
    except ValueError:
        phone = None
    testers = {p.strip()[-10:] for p in settings.razorpay_tester_phones.split(",") if p.strip()}
    if phone in testers:
        return True
    return settings.payment_gateway.strip().lower() == "razorpay" and mode() == "live"


def _client() -> razorpay.Client:
    settings = get_settings()
    return razorpay.Client(
        auth=(settings.razorpay_key_id.strip(), settings.razorpay_key_secret.strip())
    )


async def _call(request) -> Dict[str, Any]:
    """Run one blocking SDK request off the event loop."""
    if not configured():
        raise RazorpayError("Razorpay is not configured")
    try:
        data = await asyncio.to_thread(request, _client())
    except BadRequestError as exc:
        if "authentication" in str(exc).lower():
            raise RazorpayAuthError("Razorpay did not accept the API keys") from exc
        raise RazorpayError(str(exc)) from exc
    except (GatewayError, ServerError, requests.RequestException, ValueError) as exc:
        raise RazorpayError(str(exc) or "Could not reach Razorpay") from exc
    if not isinstance(data, dict):
        raise RazorpayError("Razorpay returned an invalid response")
    return data


def to_paise(amount: Any) -> int:
    return int((Decimal(str(amount)) * 100).to_integral_value())


async def create_order(*, order_id: str, amount: float) -> Dict[str, Any]:
    """Create a Razorpay order. Our own order id travels as the receipt."""
    paise = to_paise(amount)
    if paise < MIN_AMOUNT_PAISE:
        raise ValueError("The smallest payment is ₹1")
    body = {
        "amount": paise,
        "currency": "INR",
        "receipt": order_id,
        "notes": {"order_id": order_id},
    }
    order = await _call(lambda c: c.order.create(data=body, timeout=_TIMEOUT_SECONDS))
    if not order.get("id") or order.get("amount") != paise:
        raise RazorpayError("Razorpay returned an invalid order")
    return order


def verify_payment_signature(razorpay_order_id: str, payment_id: str, signature: str) -> bool:
    """HMAC-SHA256 of ``order_id|payment_id`` with the key secret."""
    try:
        _client().utility.verify_payment_signature(
            {
                "razorpay_order_id": razorpay_order_id,
                "razorpay_payment_id": payment_id,
                "razorpay_signature": signature,
            }
        )
        return True
    except (SignatureVerificationError, TypeError):
        return False


def verify_webhook_signature(raw_body: bytes, signature: str) -> bool:
    secret = get_settings().razorpay_webhook_secret.strip()
    if not secret or not signature:
        return False
    expected = hmac.new(secret.encode(), raw_body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected.encode(), signature.encode())


def _status(
    order_id: str, status: str, *, amount: Any = None, payment_id: str = "", in_progress: bool = False
) -> Dict[str, Any]:
    return {
        "status": "COMPLETED" if status == "SUCCESS" else status,
        "in_progress": in_progress,
        "result": {"orderId": order_id, "status": status, "amount": amount, "utr": payment_id},
    }


async def get_order_status(order: dict) -> Dict[str, Any]:
    """Ask Razorpay what was paid for one of our stored orders.

    Only a captured payment counts as paid. One that is authorized but not yet
    captured is captured here, because Razorpay refunds it otherwise.

    A failed attempt does not end the order: the customer can try again on it,
    so an unpaid order stays PENDING. ``in_progress`` says whether an attempt is
    still being processed.
    """
    metadata = order.get("metadata") or {}
    order_id = metadata["order_id"]
    razorpay_order_id = metadata.get("razorpay_order_id")
    if not razorpay_order_id:
        return _status(order_id, "PENDING")

    data = await _call(lambda c: c.order.payments(razorpay_order_id, timeout=_TIMEOUT_SECONDS))
    payments: List[Dict[str, Any]] = data.get("items") or []
    paid = next((p for p in payments if p.get("status") == "captured"), None)
    if not paid:
        authorized = next((p for p in payments if p.get("status") == "authorized"), None)
        if authorized:
            paid = await _call(
                lambda c: c.payment.capture(
                    authorized["id"],
                    authorized["amount"],
                    {"currency": authorized.get("currency") or "INR"},
                    timeout=_TIMEOUT_SECONDS,
                )
            )
            if paid.get("status") != "captured":
                paid = None
    if paid:
        if paid.get("currency") != "INR":
            raise RazorpayError("Unexpected payment currency")
        amount = f"{Decimal(int(paid['amount'])) / 100:.2f}"
        return _status(order_id, "SUCCESS", amount=amount, payment_id=paid["id"])

    in_progress = any(p.get("status") in ("created", "authorized") for p in payments)
    return _status(order_id, "PENDING", in_progress=in_progress)
