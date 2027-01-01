"""Recharge payments with crash-safe, idempotent wallet credit.

PayQ is the default gateway. Razorpay runs next to it (see razorpay_service)
and shares everything after "was this order paid?".

Economics: the platform keeps ``recharge_commission_rate`` (default 6%) of
every recharge. The user is credited the remainder (94%). Every credited
recharge writes a document to ``platform_commissions``.

PayQ has no documented sandbox. A wallet credit is only applied after the
server asks PayQ's check-order-status API and verifies the order id, success
status and actual paid amount. Webhook bodies are signature-verified but are
never trusted for status or amount on their own.
"""

from __future__ import annotations

import hashlib
import hmac
import logging
import uuid
from datetime import datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from typing import Any, Dict, Optional
from urllib.parse import quote

from app.core.config import get_settings
from app.core.database import get_db
from app.core.database_redis import get_redis, idempotency_key
from app.core.socket import emit_to_user
from app.services import payq_service, razorpay_service, wallet_service

logger = logging.getLogger(__name__)

_CENT = Decimal("0.01")
# PayQ orders expire after 30 minutes unpaid. Keep polling for a conservative
# grace period, then stop background polling and mark the local order failed.
# A later authoritative success (webhook/return) is still re-validated and can
# settle, so no genuinely paid order is discarded just because polling stopped.
_PENDING_EXPIRY_SECONDS = 2 * 60 * 60
# A Razorpay checkout page must be used well before its order stops being polled.
_CHECKOUT_LINK_SECONDS = 30 * 60
_GATEWAYS = ("payq", "razorpay")


def _decimal_amount(value: Any) -> Decimal:
    if isinstance(value, bool):
        raise ValueError("Invalid amount")
    text = str(value).replace(",", "").strip()
    if text.startswith("₹"):
        text = text[1:].strip()
    try:
        amount = Decimal(text)
    except (InvalidOperation, ValueError) as exc:
        raise ValueError("Invalid amount") from exc
    if not amount.is_finite():
        raise ValueError("Invalid amount")
    return amount


def normalize_recharge_amount(amount: Any) -> float:
    """Validate a user-entered recharge amount and round it to paise."""
    settings = get_settings()
    value = _decimal_amount(amount).quantize(_CENT, rounding=ROUND_HALF_UP)
    minimum = _decimal_amount(settings.min_recharge_amount)
    maximum = _decimal_amount(settings.max_recharge_amount)
    if value < minimum:
        raise ValueError(f"Minimum recharge is ₹{minimum:.0f}")
    if value > maximum:
        raise ValueError(f"Maximum recharge is ₹{maximum:.0f}")
    return float(value)


def split_recharge(amount: float) -> dict:
    """Split a gross recharge into the user credit and platform commission parts."""
    settings = get_settings()
    gross = _decimal_amount(amount).quantize(_CENT, rounding=ROUND_HALF_UP)
    total_commission = (gross * _decimal_amount(settings.recharge_commission_rate)).quantize(
        _CENT, rounding=ROUND_HALF_UP
    )
    gateway = (gross * _decimal_amount(settings.recharge_gateway_rate)).quantize(
        _CENT, rounding=ROUND_HALF_UP
    )
    service = (total_commission - gateway).quantize(_CENT, rounding=ROUND_HALF_UP)
    credit_amount = (gross - total_commission).quantize(_CENT, rounding=ROUND_HALF_UP)
    return {
        "original_amount": float(gross),
        "credit_amount": float(credit_amount),
        "total_commission": float(total_commission),
        "gateway_commission": float(gateway),
        "service_commission": float(service),
    }


def _gross_amount(amount: float, package_id: Optional[str]) -> float:
    if not package_id:
        return normalize_recharge_amount(amount)
    pkg = next((p for p in wallet_service.RECHARGE_PACKAGES if p["id"] == package_id), None)
    if not pkg:
        raise ValueError("Invalid recharge package")
    return normalize_recharge_amount(pkg["amount"])


def razorpay_link_signature(order_id: str) -> str:
    """Proves that a checkout link for this order came from us."""
    return hmac.new(
        get_settings().jwt_secret.encode(), f"razorpay-checkout:{order_id}".encode(), hashlib.sha256
    ).hexdigest()


async def _initiate_razorpay(*, user: dict, amount: float, package_id: Optional[str]) -> dict:
    """Store the recharge and point the app at our own Razorpay checkout page.

    The page creates the Razorpay order, so apps already installed need no
    update: they open ``payment_url`` exactly as they do for PayQ.
    """
    gross = _gross_amount(amount, package_id)
    now = datetime.now(timezone.utc)
    order_id = f"ord_{int(now.timestamp())}_{uuid.uuid4().hex[:10]}"
    tx_id = f"tx_recharge_{order_id}"
    await get_db().transactions.insert_one(
        {
            "transaction_id": tx_id,
            "user_id": user["user_id"],
            "type": "RECHARGE_PENDING",
            "amount": gross,
            "description": f"Recharge ₹{gross:.2f}",
            "metadata": {
                "order_id": order_id,
                "base_amount": gross,
                "package_id": package_id,
                "status": "PENDING",
                "gateway": "razorpay",
                "gateway_environment": razorpay_service.mode(),
                "initiated_at": now,
            },
            "created_at": now,
        }
    )
    splits = split_recharge(gross)
    return {
        "success": True,
        "order_id": order_id,
        "transaction_id": tx_id,
        "payment_url": (
            f"{get_settings().backend_url.rstrip('/')}/api/wallet/recharge/razorpay/checkout"
            f"?order_id={order_id}&sig={razorpay_link_signature(order_id)}"
        ),
        "amount": gross,
        "credit_amount": splits["credit_amount"],
        "commission": splits["total_commission"],
    }


async def find_razorpay_order(order_id: str) -> Optional[dict]:
    return await get_db().transactions.find_one(
        {"metadata.order_id": order_id, "metadata.gateway": "razorpay"}, {"_id": 0}
    )


async def create_razorpay_order(order: dict) -> dict:
    """Create the Razorpay order for a stored recharge, once."""
    metadata = order["metadata"]
    if metadata.get("status") != "PENDING":
        raise ValueError("This payment is already finished. Start a new one from the app.")
    if _order_age_seconds(order) > _CHECKOUT_LINK_SECONDS:
        raise ValueError("This payment page has expired. Start a new one from the app.")
    razorpay_order_id = metadata.get("razorpay_order_id")
    if not razorpay_order_id:
        created = await razorpay_service.create_order(
            order_id=metadata["order_id"], amount=order["amount"]
        )
        db = get_db()
        # Two taps can race. The first stored id wins, and both open that one.
        await db.transactions.update_one(
            {"transaction_id": order["transaction_id"], "metadata.razorpay_order_id": None},
            {"$set": {"metadata.razorpay_order_id": created["id"]}},
        )
        stored = await db.transactions.find_one({"transaction_id": order["transaction_id"]})
        razorpay_order_id = stored["metadata"]["razorpay_order_id"]
    return {
        "order_id": razorpay_order_id,
        "amount": razorpay_service.to_paise(order["amount"]),
        "currency": "INR",
    }


async def verify_razorpay_payment(order: dict, *, payment_id: str, signature: str) -> Optional[dict]:
    """Check the checkout signature, then settle. None means a bad signature."""
    metadata = order["metadata"]
    # Sign our stored Razorpay order id, never the one the browser sent.
    razorpay_order_id = metadata.get("razorpay_order_id")
    if not razorpay_order_id or not razorpay_service.verify_payment_signature(
        razorpay_order_id, payment_id, signature
    ):
        logger.warning("Razorpay signature mismatch for %s", metadata["order_id"])
        return None
    result = await verify_with_gateway(metadata["order_id"])
    if result.get("status") == "FAILED":
        # The signature proves a payment exists; Razorpay has not listed it yet.
        return {"success": False, "status": "PENDING", "message": "Payment is being confirmed"}
    return result


async def initiate_recharge(*, user: dict, amount: float, package_id: Optional[str] = None) -> dict:
    """Create a payment page for a recharge order."""
    if razorpay_service.enabled_for(user):
        return await _initiate_razorpay(user=user, amount=amount, package_id=package_id)

    settings = get_settings()
    if not payq_service.configured():
        raise ValueError(
            "Recharge is temporarily unavailable because the payment gateway is not configured."
        )

    gross = _gross_amount(amount, package_id)

    try:
        customer_mobile = payq_service.normalize_mobile(user.get("phone"))
    except ValueError as exc:
        raise ValueError(
            "Add a valid 10-digit mobile number to your profile before recharging."
        ) from exc

    now = datetime.now(timezone.utc)
    order_id = f"ord_{int(now.timestamp())}_{uuid.uuid4().hex[:10]}"
    tx_id = f"tx_recharge_{order_id}"
    db = get_db()

    await db.transactions.insert_one(
        {
            "transaction_id": tx_id,
            "user_id": user["user_id"],
            "type": "RECHARGE_PENDING",
            "amount": gross,
            "description": f"Recharge ₹{gross:.2f}",
            "metadata": {
                "order_id": order_id,
                "base_amount": gross,
                "package_id": package_id,
                "status": "PENDING",
                "gateway": "payq",
                "gateway_environment": "live",
                "created_for_verification": True,
                "initiated_at": now,
            },
            "created_at": now,
        }
    )

    return_url = settings.payq_return_url or (
        f"{settings.backend_url.rstrip('/')}/api/wallet/recharge/return"
    )
    separator = "&" if "?" in return_url else "?"
    redirect_url = f"{return_url}{separator}order_id={quote(order_id, safe='')}"

    remark2 = user.get("email") if "@" in str(user.get("email") or "") else user["user_id"]
    try:
        gateway = await payq_service.create_order(
            order_id=order_id,
            amount=gross,
            customer_mobile=customer_mobile,
            redirect_url=redirect_url,
            remark1="Simple Talk wallet recharge",
            remark2=remark2,
        )
    except Exception as exc:
        await db.transactions.update_one(
            {"transaction_id": tx_id},
            {
                "$set": {
                    "metadata.status": "FAILED",
                    "metadata.failure_reason": "GATEWAY_CREATE_FAILED",
                    "metadata.failed_at": datetime.now(timezone.utc),
                }
            },
        )
        logger.exception("PayQ order creation failed for %s", order_id)
        raise ValueError("Could not start payment. Please try again.") from exc

    gateway_order_id = str(gateway["order_id"]).strip()
    payment_url = str(gateway["payment_url"]).strip()

    # Persist the gateway identifiers before returning the URL. If this update
    # fails, do not hand the user a live payment page we cannot settle.
    try:
        await db.transactions.update_one(
            {"transaction_id": tx_id},
            {
                "$set": {
                    "metadata.gateway_order_id": gateway_order_id,
                    "metadata.payment_url": payment_url,
                    "metadata.gateway_status": "CREATED",
                    "metadata.last_checked_at": now,
                }
            },
        )
    except Exception as exc:
        logger.exception("Could not persist PayQ order id for %s", order_id)
        try:
            await db.transactions.update_one(
                {"transaction_id": tx_id},
                {
                    "$set": {
                        "metadata.status": "FAILED",
                        "metadata.failure_reason": "GATEWAY_ORDER_PERSIST_FAILED",
                        "metadata.failed_at": datetime.now(timezone.utc),
                    }
                },
            )
        except Exception:
            logger.exception("Could not mark failed recharge %s", order_id)
        raise ValueError("Could not start payment. Please try again.") from exc

    splits = split_recharge(gross)
    return {
        "success": True,
        "order_id": order_id,
        "gateway_order_id": gateway_order_id,
        "transaction_id": tx_id,
        "payment_url": payment_url,
        "amount": gross,
        "credit_amount": splits["credit_amount"],
        "commission": splits["total_commission"],
    }


async def _claim_order(order_id: str, *, allow_reverify: bool) -> Optional[dict]:
    """Atomically claim a pending recharge for processing. Returns the transaction or None."""
    db = get_db()
    tx = await db.transactions.find_one({"metadata.order_id": order_id}, {"_id": 0})
    if not tx:
        return None
    if tx.get("type") == "RECHARGE" or (tx.get("metadata") or {}).get("status") == "SUCCESS":
        return None

    claimable = ["PENDING"]
    if allow_reverify:
        # A late but authoritative success (webhook/return after our local
        # timeout) must still be able to settle. FAILED orders have never been
        # credited, and the success payload is re-validated before we get here.
        claimable.extend(["PROCESSING", "FAILED"])
    claimed = await db.transactions.find_one_and_update(
        {
            "transaction_id": tx["transaction_id"],
            "type": "RECHARGE_PENDING",
            "metadata.order_id": order_id,
            "metadata.status": {"$in": claimable},
        },
        {
            "$set": {
                "metadata.status": "PROCESSING",
                "metadata.processing_at": datetime.now(timezone.utc),
            }
        },
        return_document=True,
    )
    return claimed


async def _mark_review(
    order_id: str,
    reason: str,
    payment: Dict[str, Any],
    *,
    paid_amount: Optional[float] = None,
) -> None:
    db = get_db()
    gateway_order_id = payq_service.order_id(payment)
    await db.transactions.update_one(
        {
            "metadata.order_id": order_id,
            "type": "RECHARGE_PENDING",
            "metadata.status": {"$in": ["PENDING", "PROCESSING", "REVIEW", "FAILED"]},
        },
        {
            "$set": {
                "metadata.status": "REVIEW",
                "metadata.review_reason": reason,
                "metadata.gateway_status": payq_service.payment_status(payment),
                "metadata.gateway_reported_order_id": gateway_order_id or None,
                "metadata.gateway_transaction_id": payq_service.utr(payment) or None,
                "metadata.gateway_amount": paid_amount,
                "metadata.reviewed_at": datetime.now(timezone.utc),
                "metadata.last_checked_at": datetime.now(timezone.utc),
            }
        },
    )
    logger.critical(
        "Recharge %s requires review (%s): gateway status=%s amount=%s",
        order_id,
        reason,
        payq_service.payment_status(payment),
        payq_service.amount(payment),
    )


def _validate_success_payment(order: dict, payment: Dict[str, Any]) -> tuple[bool, str, Optional[float]]:
    """Validate the authoritative PayQ status against the stored order."""
    if not payq_service.is_success(payment):
        return False, "NOT_SUCCESS", None

    metadata = order.get("metadata") or {}
    order_id = str(metadata.get("order_id") or "")
    gateway_order_id = payq_service.order_id(payment)
    if not gateway_order_id or gateway_order_id != order_id:
        return False, "ORDER_ID_MISMATCH", None

    raw_amount = payq_service.amount(payment)
    if raw_amount is None or str(raw_amount).strip() == "":
        return False, "AMOUNT_MISSING", None
    try:
        paid = _decimal_amount(raw_amount).quantize(_CENT, rounding=ROUND_HALF_UP)
        expected = _decimal_amount(order.get("amount")).quantize(_CENT, rounding=ROUND_HALF_UP)
    except ValueError:
        return False, "AMOUNT_INVALID", None
    if paid != expected:
        return False, "AMOUNT_MISMATCH", float(paid)
    return True, "", float(paid)


async def _pay_first_recharge_referral(user_id: str) -> None:
    """Best-effort referral bonus; idempotent in referral_service."""
    try:
        from app.services import referral_service

        await referral_service.maybe_pay_first_recharge_bonus(user_id)
    except Exception:
        logger.exception("referral bonus failed for %s", user_id)


async def process_order_success(
    order_id: str,
    *,
    verified_payment: Dict[str, Any],
    gateway_transaction_id: Optional[str] = None,
) -> dict:
    """Idempotently credit a verified successful order.

    Safe to call from the signed webhook, the return page, the in-app verify
    call, or the background reconciler at the same time: the order status claim
    prevents duplicate work and the wallet credit itself is atomic + idempotent.
    """
    db = get_db()
    r = get_redis()

    tx = await db.transactions.find_one({"metadata.order_id": order_id}, {"_id": 0})
    if not tx:
        return {"success": False, "status": "NOT_FOUND", "message": "Order not found"}
    if tx.get("type") == "RECHARGE" or (tx.get("metadata") or {}).get("status") == "SUCCESS":
        await _pay_first_recharge_referral(tx["user_id"])
        wallet = await wallet_service.get_wallet(tx["user_id"])
        return {
            "success": True,
            "status": "SUCCESS",
            "message": "Already credited",
            "already": True,
            "balance": wallet.get("balance", 0),
            "credited": (tx.get("metadata") or {}).get("credit_amount"),
        }

    valid, reason, paid_amount = _validate_success_payment(tx, verified_payment)
    if not valid:
        await _mark_review(order_id, reason, verified_payment, paid_amount=paid_amount)
        return {
            "success": False,
            "status": "REVIEW",
            "message": "Payment could not be automatically credited and needs review",
            "reason": reason,
        }

    claimed = await _claim_order(order_id, allow_reverify=True)
    if claimed is None:
        current = await db.transactions.find_one({"metadata.order_id": order_id}, {"_id": 0})
        if not current:
            return {"success": False, "status": "NOT_FOUND", "message": "Order not found"}
        if current and (
            current.get("type") == "RECHARGE"
            or (current.get("metadata") or {}).get("status") == "SUCCESS"
        ):
            await _pay_first_recharge_referral(current["user_id"])
            wallet = await wallet_service.get_wallet(current["user_id"])
            return {
                "success": True,
                "status": "SUCCESS",
                "message": "Already credited",
                "already": True,
                "balance": wallet.get("balance", 0),
                "credited": (current.get("metadata") or {}).get("credit_amount"),
            }
        status = (current or {}).get("metadata", {}).get("status") or "PENDING"
        return {"success": False, "status": status, "message": "Order is being processed"}

    gross = float(claimed.get("amount") or 0)
    splits = split_recharge(gross)
    user_id = claimed["user_id"]
    now = datetime.now(timezone.utc)
    gateway_order_id = payq_service.order_id(verified_payment) or order_id
    gateway_utr = payq_service.utr(verified_payment) or gateway_transaction_id

    # 1. Credit the user's spendable wallet (94%) exactly once.
    applied, wallet = await wallet_service.credit_balance_once(
        user_id, splits["credit_amount"], order_id
    )
    if not applied:
        logger.warning("Recharge %s wallet credit already applied; continuing settlement", order_id)

    # 2. Credit the platform wallet once and log the commission ledger once.
    await wallet_service.add_platform_balance_once(splits["total_commission"], order_id)
    await wallet_service.record_platform_commission(
        commission_type="RECHARGE_COMMISSION",
        amount=splits["total_commission"],
        source_id=order_id,
        user_id=user_id,
        gross_amount=splits["original_amount"],
        model_earnings=splits["credit_amount"],
        gateway_commission=splits["gateway_commission"],
        service_commission=splits["service_commission"],
        commission_id=f"pcom_recharge_{order_id}",
        metadata={
            "order_id": order_id,
            "transaction_id": claimed["transaction_id"],
            "gateway": (claimed.get("metadata") or {}).get("gateway"),
            "gateway_order_id": gateway_order_id,
            "gateway_transaction_id": gateway_utr,
            "utr": gateway_utr,
            "gateway_commission": splits["gateway_commission"],
            "service_commission": splits["service_commission"],
        },
    )

    # 3. Mark the recharge transaction SUCCESS.
    await db.transactions.update_one(
        {"transaction_id": claimed["transaction_id"]},
        {
            "$set": {
                "type": "RECHARGE",
                "description": (
                    f"Recharge ₹{splits['original_amount']:.2f} — "
                    f"₹{splits['credit_amount']:.2f} credited after "
                    f"₹{splits['total_commission']:.2f} fee"
                ),
                "metadata.status": "SUCCESS",
                "metadata.gateway_order_id": gateway_order_id,
                "metadata.gateway_status": payq_service.payment_status(verified_payment),
                "metadata.gateway_transaction_id": gateway_utr,
                "metadata.utr": gateway_utr,
                "metadata.gateway_amount": splits["original_amount"],
                "metadata.credit_amount": splits["credit_amount"],
                "metadata.completed_at": now,
                "metadata.verified_at": now,
                "metadata.last_checked_at": now,
                "metadata.commission_breakdown": splits,
            },
            "$unset": {
                "metadata.failure_reason": "",
                "metadata.failed_at": "",
                "metadata.review_reason": "",
                "metadata.reviewed_at": "",
            },
        },
    )

    # 4. Referral bonus (never blocks the credit).
    await _pay_first_recharge_referral(user_id)

    if r:
        try:
            await r.delete(idempotency_key(f"recharge:{order_id}"))
        except Exception:
            pass

    wallet = await wallet_service.get_wallet(user_id)
    await emit_to_user(
        user_id,
        "wallet_updated",
        {"balance": wallet.get("balance", 0), "order_id": order_id},
    )
    return {
        "success": True,
        "status": "SUCCESS",
        "balance": wallet.get("balance", 0),
        "credited": splits["credit_amount"],
        "commission": splits["total_commission"],
        "gateway_order_id": gateway_order_id,
        "gateway_transaction_id": gateway_utr,
    }


def _order_age_seconds(order: dict) -> float:
    created_at = order.get("created_at")
    if not isinstance(created_at, datetime):
        return float("inf")
    if created_at.tzinfo is None:
        created_at = created_at.replace(tzinfo=timezone.utc)
    return (datetime.now(timezone.utc) - created_at).total_seconds()


_TEST_PAID = {
    "success": True,
    "status": "SUCCESS",
    "test": True,
    "credited": 0,
    "message": "Test payment verified. No real money was added.",
}


async def verify_with_gateway(
    order_id: str,
    *,
    gateway_transaction_id: Optional[str] = None,
) -> dict:
    """Ask the order's own gateway for its status and settle it if paid."""
    db = get_db()
    order = await db.transactions.find_one({"metadata.order_id": order_id}, {"_id": 0})
    if not order:
        return {"success": False, "status": "NOT_FOUND", "message": "Order not found"}
    metadata = order.get("metadata") or {}
    gateway = metadata.get("gateway")
    if gateway not in _GATEWAYS:
        # Never poll a legacy Cashfree/KwikUPI order through these. Those require
        # manual reconciliation with the gateway that created them.
        return {
            "success": False,
            "status": "LEGACY",
            "message": "This order was created by a previous payment gateway",
        }
    if order.get("type") == "RECHARGE" or metadata.get("status") == "SUCCESS":
        await _pay_first_recharge_referral(order["user_id"])
        wallet = await wallet_service.get_wallet(order["user_id"])
        return {
            "success": True,
            "status": "SUCCESS",
            "already": True,
            "balance": wallet.get("balance", 0),
            "credited": metadata.get("credit_amount"),
        }
    if metadata.get("status") == "REVIEW":
        return {
            "success": False,
            "status": "REVIEW",
            "message": metadata.get("review_reason") or "Payment needs review",
        }

    if metadata.get("status") == "TEST_PAID":
        return dict(_TEST_PAID)
    is_test = gateway == "razorpay" and metadata.get("gateway_environment") == "test"
    if is_test and razorpay_service.mode() == "live":
        # Left over from testing; the live keys cannot see it.
        await db.transactions.update_one(
            {"metadata.order_id": order_id, "metadata.status": {"$in": ["PENDING", "PROCESSING"]}},
            {"$set": {"metadata.status": "FAILED", "metadata.failure_reason": "TEST_KEYS_RETIRED"}},
        )
        return {"success": True, "status": "FAILED", "message": "Test order expired"}

    try:
        if gateway == "razorpay":
            payment = await razorpay_service.get_order_status(order)
        else:
            payment = await payq_service.get_order_status(order_id)
    except Exception as exc:
        logger.warning("%s status check failed for %s: %s", gateway, order_id, exc)
        await db.transactions.update_one(
            {"metadata.order_id": order_id},
            {
                "$set": {
                    "metadata.gateway_status": "STATUS_CHECK_FAILED",
                    "metadata.last_gateway_error": str(exc)[:300],
                    "metadata.last_checked_at": datetime.now(timezone.utc),
                }
            },
        )
        return {
            "success": False,
            "status": "PENDING",
            "message": "Gateway status is temporarily unavailable",
            "retryable": True,
        }

    now = datetime.now(timezone.utc)
    status_order_id = payq_service.order_id(payment)
    gateway_status = payq_service.payment_status(payment) or "UNKNOWN"
    gateway_utr = payq_service.utr(payment) or gateway_transaction_id

    if status_order_id and status_order_id != order_id:
        await _mark_review(order_id, "STATUS_ORDER_ID_MISMATCH", payment)
        return {"success": False, "status": "REVIEW", "message": "Order id mismatch"}

    observed = {
        "metadata.gateway_status": gateway_status,
        "metadata.last_checked_at": now,
    }
    if status_order_id:
        observed["metadata.gateway_order_id"] = status_order_id
    if gateway_utr:
        observed["metadata.gateway_transaction_id"] = gateway_utr
        observed["metadata.utr"] = gateway_utr
    await db.transactions.update_one({"metadata.order_id": order_id}, {"$set": observed})

    classification = payq_service.classify(payment)
    if classification == "SUCCESS" and is_test and not get_settings().razorpay_credit_test_payments:
        # Fake money must not reach a real wallet, where it could be spent on
        # creators who then withdraw real money.
        await db.transactions.update_one(
            {"metadata.order_id": order_id, "type": "RECHARGE_PENDING"},
            {"$set": {"metadata.status": "TEST_PAID", "metadata.verified_at": now}},
        )
        return dict(_TEST_PAID)
    if classification == "SUCCESS":
        return await process_order_success(
            order_id,
            verified_payment=payment,
            gateway_transaction_id=gateway_utr,
        )

    if classification == "FAILED":
        await db.transactions.update_one(
            {
                "metadata.order_id": order_id,
                "metadata.status": {"$in": ["PENDING", "PROCESSING"]},
            },
            {
                "$set": {
                    "metadata.status": "FAILED",
                    "metadata.failure_reason": "GATEWAY_FAILED",
                    "metadata.gateway_status": gateway_status,
                    "metadata.failed_at": now,
                    "metadata.last_checked_at": now,
                }
            },
        )
        return {
            "success": True,
            "status": "FAILED",
            "message": "Payment failed",
        }

    if classification == "PENDING":
        if _order_age_seconds(order) > _PENDING_EXPIRY_SECONDS:
            # PayQ expires unpaid orders after 30 minutes. Stop polling after a
            # generous grace period. No money is credited.
            await db.transactions.update_one(
                {
                    "metadata.order_id": order_id,
                    "metadata.status": {"$in": ["PENDING", "PROCESSING"]},
                },
                {
                    "$set": {
                        "metadata.status": "FAILED",
                        "metadata.failure_reason": "GATEWAY_TIMEOUT",
                        "metadata.gateway_status": gateway_status,
                        "metadata.failed_at": now,
                        "metadata.last_checked_at": now,
                    }
                },
            )
            return {
                "success": True,
                "status": "FAILED",
                "message": "Payment expired",
            }
        await db.transactions.update_one(
            {
                "metadata.order_id": order_id,
                "metadata.status": {"$in": ["PENDING", "PROCESSING"]},
            },
            {
                "$set": {
                    "metadata.status": "PENDING",
                    "metadata.gateway_status": gateway_status or "PENDING",
                    "metadata.last_checked_at": now,
                }
            },
        )
        if gateway == "razorpay" and not payment.get("in_progress"):
            # Closed or declined: tell the user so. The stored order stays
            # PENDING, so a late payment on it is still found and credited.
            return {"success": True, "status": "FAILED", "message": "No payment was made"}
        return {
            "success": True,
            "status": "PENDING",
            "message": "Payment is still pending",
        }

    await _mark_review(order_id, "UNKNOWN_GATEWAY_STATUS", payment)
    return {
        "success": False,
        "status": "REVIEW",
        "message": "Unexpected payment status",
    }


async def handle_razorpay_webhook(payload: Dict[str, Any]) -> dict:
    """A signed Razorpay event only tells us which order to check again."""
    entities = payload.get("payload") or {}
    payment = (entities.get("payment") or {}).get("entity") or {}
    order = (entities.get("order") or {}).get("entity") or {}
    razorpay_order_id = payment.get("order_id") or order.get("id")
    if not razorpay_order_id:
        return {"status": "IGNORED"}
    tx = await get_db().transactions.find_one(
        {"metadata.razorpay_order_id": str(razorpay_order_id)}, {"_id": 0, "metadata.order_id": 1}
    )
    if not tx:
        return {"status": "IGNORED"}
    return await verify_with_gateway(tx["metadata"]["order_id"])


async def handle_webhook_payload(payload: Dict[str, Any]) -> dict:
    """Resolve the order from a verified webhook and re-check it with PayQ."""
    nested = payload.get("result")
    if not isinstance(nested, dict):
        nested = payload.get("data")
    if not isinstance(nested, dict):
        nested = payload.get("payload")
    if not isinstance(nested, dict):
        nested = {}

    def first(*keys: str) -> Any:
        for source in (payload, nested):
            for key in keys:
                value = source.get(key)
                if value not in (None, ""):
                    return value
        return None

    order_id = first("order_id", "orderId")
    transaction_id = first("utr", "transaction_id", "transactionId", "txn_id")
    if not order_id:
        raise ValueError("order_id is required")
    return await verify_with_gateway(
        str(order_id),
        gateway_transaction_id=str(transaction_id) if transaction_id else None,
    )


async def reconcile_pending_orders(max_age_minutes: int = 10) -> int:
    """Settle pending recharges the user may have abandoned after paying."""
    db = get_db()
    cutoff = datetime.now(timezone.utc) - timedelta(minutes=max_age_minutes)
    pending = (
        await db.transactions.find(
            {
                "type": "RECHARGE_PENDING",
                "metadata.status": {"$in": ["PENDING", "PROCESSING"]},
                "metadata.gateway": {"$in": list(_GATEWAYS)},
                "metadata.dev_mode": {"$ne": True},
                "created_at": {"$lt": cutoff},
            },
            {"_id": 0, "metadata.order_id": 1},
        )
        .sort("metadata.last_checked_at", 1)
        .limit(50)
        .to_list(50)
    )
    settled = 0
    for row in pending:
        order_id = (row.get("metadata") or {}).get("order_id")
        if not order_id:
            continue
        try:
            result = await verify_with_gateway(order_id)
        except Exception:
            logger.exception("Pending recharge reconciliation failed for %s", order_id)
            continue
        if result.get("status") == "SUCCESS" and not result.get("already"):
            settled += 1
    if settled:
        logger.info("Reconciler settled %s pending recharges", settled)
    return settled
