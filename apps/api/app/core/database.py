from motor.motor_asyncio import AsyncIOMotorClient, AsyncIOMotorDatabase

from app.core.config import get_settings

_client: AsyncIOMotorClient | None = None
_db: AsyncIOMotorDatabase | None = None


async def connect_db() -> AsyncIOMotorDatabase:
    global _client, _db
    settings = get_settings()
    _client = AsyncIOMotorClient(settings.mongodb_uri)
    _db = _client[settings.mongodb_db]
    await _ensure_indexes(_db)
    return _db


async def close_db() -> None:
    global _client, _db
    if _client is not None:
        _client.close()
    _client = None
    _db = None


def get_db() -> AsyncIOMotorDatabase:
    if _db is None:
        raise RuntimeError("Database not initialized")
    return _db


async def _ensure_indexes(db: AsyncIOMotorDatabase) -> None:
    await db.users.create_index("user_id", unique=True)
    await db.users.create_index("phone", unique=True, sparse=True)
    await db.users.update_many({"username": None}, {"$unset": {"username": ""}})
    await db.users.create_index("username", unique=True, sparse=True)
    await db.users.create_index("referral_code", sparse=True)
    await db.users.create_index("model_referral_code", sparse=True)
    await db.users.create_index("model_referred_by", sparse=True)
    await db.creator_profiles.create_index("user_id", unique=True)
    await db.creator_profiles.create_index("verification_status")
    await db.creator_profiles.create_index(
        [("is_approved", 1), ("is_dnd", 1), ("is_online", -1), ("avg_rating", -1)]
    )
    await db.creator_profiles.create_index("gender")
    await db.creator_profiles.create_index("languages")
    await db.creator_profiles.create_index("category")
    await db.creator_profiles.create_index("search_text")
    await db.wallets.create_index("user_id", unique=True)
    await db.call_records.create_index("call_id", unique=True)
    await db.call_records.create_index([("receiver_id", 1), ("status", 1)])
    await db.call_records.create_index([("caller_id", 1), ("created_at", -1)])
    await db.call_records.create_index([("status", 1), ("created_at", -1)])
    await db.transactions.create_index("transaction_id", unique=True)
    await db.transactions.create_index([("user_id", 1), ("created_at", -1)])
    await db.transactions.create_index([("type", 1), ("created_at", -1)])
    await db.transactions.create_index("metadata.order_id", sparse=True)
    # Legacy gateway identifier; retained for auditing old orders. New PayQ
    # orders use metadata.gateway_order_id instead.
    await db.transactions.create_index("metadata.payment_id", sparse=True)
    await db.transactions.create_index("metadata.razorpay_order_id", sparse=True)
    await db.platform_wallet.create_index("platform_id", unique=True)
    await db.model_referral_bonuses.create_index("withdrawal_request_id", unique=True, sparse=True)
    await db.model_referral_bonuses.create_index([("referrer_id", 1), ("created_at", -1)])
    await db.platform_commissions.create_index("commission_id", unique=True, sparse=True)
    await db.platform_commissions.create_index([("type", 1), ("created_at", -1)])
    await db.platform_commissions.create_index([("user_id", 1), ("created_at", -1)])
    await db.platform_commissions.create_index("order_id", sparse=True)
    await db.platform_commissions.create_index(
        [("source_id", 1), ("type", 1), ("minute", 1)], sparse=True
    )
    await db.push_tokens.create_index("user_id", unique=True)
    await db.push_tokens.create_index("device_push_token")
    await db.follows.create_index([("follower_id", 1), ("creator_id", 1)], unique=True)
    await db.follows.create_index("creator_id")
    await db.reviews.create_index("creator_id")
    await db.reviews.create_index("call_id")
    await db.blocks.create_index([("blocker_id", 1), ("blocked_id", 1)], unique=True)
    await db.notifications.create_index([("user_id", 1), ("created_at", -1)])
    await db.notifications.create_index([("user_id", 1), ("read", 1)])
    await db.withdrawal_requests.create_index([("status", 1), ("created_at", -1)])
    await db.withdrawal_requests.create_index("user_id")
    await db.withdrawal_increase_requests.create_index([("user_id", 1), ("status", 1)])
    await db.chat_conversations.create_index("conversation_id", unique=True)
    await db.chat_conversations.create_index([("fan_id", 1), ("creator_id", 1)], unique=True)
    await db.chat_conversations.create_index([("fan_id", 1), ("updated_at", -1)])
    await db.chat_conversations.create_index([("creator_id", 1), ("updated_at", -1)])
    await db.chat_messages.create_index("message_id", unique=True)
    await db.chat_messages.create_index(
        [("sender_id", 1), ("client_message_id", 1)], unique=True
    )
    await db.chat_messages.create_index([("conversation_id", 1), ("created_at", -1)])
    await db.support_messages.create_index([("user_id", 1), ("created_at", -1)])
    await db.support_messages.create_index([("created_at", -1)])
    await db.otp_codes.create_index("phone")
    await db.reports.create_index("reported_id")
    await db.reports.create_index([("created_at", -1)])
    await db.account_deletion_requests.create_index([("status", 1), ("created_at", -1)])
    await db.verification_requests.create_index([("user_id", 1), ("status", 1)])
    await db.admin_audit.create_index([("created_at", -1)])
    await db.otp_codes.create_index("expires_at", expireAfterSeconds=0)
