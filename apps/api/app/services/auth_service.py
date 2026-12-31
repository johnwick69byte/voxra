import base64
import logging
import random
import string
import uuid
from datetime import datetime, timedelta, timezone
from typing import Optional, Tuple

import httpx

from app.core.config import get_settings
from app.core.database import get_db
from app.core.security import create_access_token

logger = logging.getLogger(__name__)

_MC_TOKEN: Optional[str] = None
_MC_TOKEN_EXPIRES: Optional[datetime] = None
_MC_BASE = "https://cpaas.messagecentral.com"


def _normalize_phone(country_code: str, phone: str) -> str:
    digits = "".join(c for c in phone if c.isdigit())
    cc = country_code if country_code.startswith("+") else f"+{country_code}"
    return f"{cc}{digits}"


def _split_phone(full: str) -> Tuple[str, str]:
    """Return (country_code_digits, mobile_digits) from E.164-style phone."""
    digits = "".join(c for c in full if c.isdigit())
    if digits.startswith("91") and len(digits) > 10:
        return "91", digits[2:]
    if len(digits) > 10:
        return digits[:-10], digits[-10:]
    return "91", digits[-10:]


def _looks_like_jwt(value: str) -> bool:
    return value.startswith("eyJ") and value.count(".") >= 2


def _is_direct_auth_token(value: str) -> bool:
    """Values MessageCentral accepts as-is in the `authToken` header.

    - JWT copied from the dashboard "Generate token" button.
    - Dashboard API key (starts with "MC_"). This is NOT the account password,
      so sending it as Base64 `key` to the token API returns "password is wrong".
    """
    return _looks_like_jwt(value) or value.startswith("MC_")


def _password_as_base64_key(raw: str) -> str:
    """MessageCentral token API `key` must be the dashboard password in Base64."""
    compact = "".join(raw.split())
    try:
        base64.b64decode(compact, validate=True)
        if "." not in compact:
            return compact
    except Exception:
        pass
    return base64.b64encode(raw.encode("utf-8")).decode("ascii")


async def _get_messagecentral_token() -> Optional[str]:
    global _MC_TOKEN, _MC_TOKEN_EXPIRES
    settings = get_settings()
    secret = (settings.messagecentral_api_key or "").strip()
    if not secret:
        return None
    if _MC_TOKEN and _MC_TOKEN_EXPIRES and datetime.now(timezone.utc) < _MC_TOKEN_EXPIRES:
        return _MC_TOKEN

    # A JWT or an MC_ API key goes straight into the authToken header; only a
    # plain dashboard password is exchanged for a token below.
    if _is_direct_auth_token(secret):
        _MC_TOKEN = secret
        _MC_TOKEN_EXPIRES = datetime.now(timezone.utc) + timedelta(hours=20)
        return _MC_TOKEN

    params = {
        "customerId": settings.messagecentral_customer_id,
        "key": _password_as_base64_key(secret),
        "scope": "NEW",
        "country": "91",
    }
    if settings.messagecentral_email:
        params["email"] = settings.messagecentral_email
    try:
        async with httpx.AsyncClient(timeout=30) as client:
            resp = await client.get(
                f"{_MC_BASE}/auth/v1/authentication/token",
                params=params,
                headers={"accept": "*/*"},
            )
            data = resp.json() if resp.content else {}
            token = (
                data.get("token")
                or data.get("authToken")
                or (data.get("data") or {}).get("authToken")
                or (data.get("data") or {}).get("token")
            )
            if not token:
                logger.error(
                    "MessageCentral token response missing token (status=%s): %s",
                    resp.status_code,
                    data,
                )
                return None
            _MC_TOKEN = token
            _MC_TOKEN_EXPIRES = datetime.now(timezone.utc) + timedelta(hours=20)
            return token
    except Exception:
        logger.exception("MessageCentral token fetch failed")
        return None


def _mc_ok(data: dict) -> bool:
    inner = data.get("data") if isinstance(data.get("data"), dict) else {}
    code = data.get("responseCode", data.get("status"))
    inner_code = (inner or {}).get("responseCode")
    status = str((inner or {}).get("verificationStatus") or "").upper()
    if code in (200, "200", 0, "0") or inner_code in (200, "200", 0, "0"):
        return True
    if status in {"VERIFIED", "SUCCESS", "OTP_VERIFIED"}:
        return True
    msg = str(data.get("message") or "").upper()
    return msg in {"SUCCESS", "VERIFICATION_SUCCESS", "OTP_VERIFIED"}


def _mc_verification_id(data: dict) -> Optional[str]:
    """Docs sometimes typo this as verficationId."""
    inner = data.get("data") if isinstance(data.get("data"), dict) else {}
    blobs = [inner or {}, data]
    for blob in blobs:
        for key in ("verificationId", "verficationId", "verification_id"):
            val = blob.get(key)
            if val not in (None, ""):
                return str(val)
    return None


async def _send_messagecentral_otp(full: str) -> Optional[str]:
    """
    Docs curl:
      POST https://cpaas.messagecentral.com/verification/v3/send
        ?countryCode=91&flowType=SMS&mobileNumber=9999999999
      Header: authToken: <jwt>
    otpLength=4 matches the app and the MessageCentral default.
    """
    token = await _get_messagecentral_token()
    if not token:
        return None
    country_code, mobile = _split_phone(full)
    # Exact docs query shape (flowType, not BowType).
    params = {
        "countryCode": country_code,
        "flowType": "SMS",
        "mobileNumber": mobile,
        "otpLength": 4,
    }
    try:
        async with httpx.AsyncClient(timeout=30) as client:
            resp = await client.post(
                f"{_MC_BASE}/verification/v3/send",
                params=params,
                headers={"authToken": token},
            )
            data = resp.json() if resp.content else {}
            verification_id = _mc_verification_id(data)
            if resp.status_code >= 400 or not _mc_ok(data) or not verification_id:
                logger.error(
                    "MessageCentral OTP send failed: status=%s url=%s body=%s",
                    resp.status_code,
                    str(resp.request.url),
                    data or resp.text,
                )
                return None
            return verification_id
    except Exception:
        logger.exception("MessageCentral OTP send failed for %s", full)
        return None


async def _validate_messagecentral_otp(verification_id: str, code: str) -> bool:
    """
    Docs curl:
      GET https://cpaas.messagecentral.com/verification/v3/validateOtp
        ?verificationId=2949&code=1476
      Header: authToken: <jwt>
    """
    token = await _get_messagecentral_token()
    if not token:
        return False
    try:
        async with httpx.AsyncClient(timeout=30) as client:
            resp = await client.get(
                f"{_MC_BASE}/verification/v3/validateOtp",
                params={"verificationId": verification_id, "code": code},
                headers={"authToken": token},
            )
            data = resp.json() if resp.content else {}
            if resp.status_code >= 400 or not _mc_ok(data):
                logger.warning(
                    "MessageCentral OTP validate failed: status=%s body=%s",
                    resp.status_code,
                    data or resp.text,
                )
                return False
            return True
    except Exception:
        logger.exception("MessageCentral OTP validate failed")
        return False


async def send_otp(country_code: str, phone: str) -> dict:
    settings = get_settings()
    full = _normalize_phone(country_code, phone)
    db = get_db()

    if settings.messagecentral_api_key:
        verification_id = await _send_messagecentral_otp(full)
        if not verification_id:
            return {
                "success": False,
                "message": "Could not send OTP SMS. Check MessageCentral credentials and retry.",
                "dev": False,
            }
        # Only once the new SMS is out, so a failed resend leaves the code the
        # person already has usable.
        await db.otp_codes.delete_many({"phone": full})
        await db.otp_codes.insert_one(
            {
                "phone": full,
                "verification_id": verification_id,
                "provider": "messagecentral",
                "created_at": datetime.now(timezone.utc),
                "expires_at": datetime.now(timezone.utc) + timedelta(minutes=15),
            }
        )
        return {
            "success": True,
            "message": "OTP sent successfully",
            "verification_id": verification_id,
        }

    return {
        "success": False,
        "message": "OTP SMS is not configured.",
    }


async def verify_otp(
    country_code: str,
    phone: str,
    otp: str,
    user_type: Optional[str] = None,
    verification_id: Optional[str] = None,
) -> dict:
    full = _normalize_phone(country_code, phone)
    db = get_db()
    record = await db.otp_codes.find_one({"phone": full}, sort=[("created_at", -1)])
    # Same rule as the previous app: real SMS is checked, and 7723 is accepted as-is.
    DEFAULT_TEST_OTP = "7723"
    # The id must be the one issued for this phone. Trusting the id from the
    # request would let a code sent to one phone open another phone's account.
    stored_id = (record or {}).get("verification_id")
    if verification_id and str(verification_id) != str(stored_id):
        stored_id = None
    valid = False
    if otp.strip() == DEFAULT_TEST_OTP:
        logger.info("Default test OTP used for phone: %s", full)
        valid = True
    elif stored_id:
        valid = await _validate_messagecentral_otp(str(stored_id), otp)
    elif record and record.get("code") == otp:
        valid = True
    if not valid:
        return {"success": False, "message": "Invalid OTP"}

    await db.otp_codes.delete_many({"phone": full})

    user = await db.users.find_one({"phone": full}, {"_id": 0})
    is_new = False
    if not user:
        is_new = True
        user_id = f"usr_{uuid.uuid4().hex[:12]}"
        utype = user_type or "user"
        user = {
            "user_id": user_id,
            "phone": full,
            "name": None,
            "picture": None,
            "user_type": utype,
            "profile_complete": False,
            "is_suspended": False,
            "created_at": datetime.now(timezone.utc),
            "updated_at": datetime.now(timezone.utc),
        }
        await db.users.insert_one(user)
        await db.wallets.insert_one(
            {
                "user_id": user_id,
                "balance": 0.0,
                "earnings_balance": 0.0,
                "updated_at": datetime.now(timezone.utc),
            }
        )
        if utype == "creator":
            await db.creator_profiles.insert_one(
                {
                    "user_id": user_id,
                    "bio": "",
                    "images": [],
                    "audio_rate_per_minute": None,
                    "video_rate_per_minute": None,
                    "instant_call_enabled": True,
                    "is_dnd": False,
                    "is_approved": False,
                    "is_online": False,
                    "avg_rating": None,
                    "review_count": 0,
                    "verification_status": "pending_profile",
                    "created_at": datetime.now(timezone.utc),
                }
            )

    token = create_access_token(user["user_id"], user["user_type"])
    safe = {k: v for k, v in user.items() if k != "_id"}
    return {
        "success": True,
        "token": token,
        "user": safe,
        "is_new": is_new,
    }


async def generate_referral_code(
    *,
    prefix: str = "",
    length: int = 8,
    field: str = "referral_code",
) -> str:
    """Generate a unique user or model referral code.

    Defaults preserve the original 8-character user referral codes. Model
    referrals pass ``prefix=MDL`` plus the shorter configured length and check
    the ``model_referral_code`` field for uniqueness.
    """
    db = get_db()
    while True:
        code = f"{prefix}{''.join(random.choices(string.ascii_uppercase + string.digits, k=length))}"
        exists = await db.users.find_one({field: code})
        if not exists:
            return code
