from contextlib import asynccontextmanager
import asyncio
import logging

from fastapi import FastAPI, APIRouter
from fastapi.middleware.cors import CORSMiddleware
import socketio

from app.core.config import get_settings
from app.core.database import connect_db, close_db
from app.core.database_redis import connect_redis, close_redis
from app.core.socket import sio
from app.routers import auth, creators, calls, wallet, admin, misc, earnings, model_referral, chat
from app.services import call_service

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("voxora")


async def _sweeper_loop():
    ticks = 0
    while True:
        try:
            n = await call_service.sweep_stuck_calls()
            if n:
                logger.info("Swept %s stuck calls", n)
            from app.services import presence_service

            flipped = await presence_service.reconcile_offline_creators()
            if flipped:
                logger.info("Marked %s creators offline", flipped)
            # Every ~2 minutes, settle recharges the user may have abandoned after paying.
            ticks += 1
            if ticks % 60 == 0:
                from app.services import account_deletion_service

                await account_deletion_service.process_due()
            if ticks % 2 == 0:
                from app.services import payment_service

                settled = await payment_service.reconcile_pending_orders()
                if settled:
                    logger.info("Settled %s pending recharges", settled)
        except Exception:
            logger.exception("sweeper error")
        await asyncio.sleep(60)


@asynccontextmanager
async def lifespan(app: FastAPI):
    await connect_db()
    try:
        await connect_redis()
    except Exception:
        logger.warning("Redis unavailable at startup — presence/locks degraded until Redis is up")
    from app.services import presence_service

    await presence_service.ensure_redis_or_warn()
    try:
        resumed = await call_service.resume_live_calls()
        if resumed:
            logger.info("Resumed billing for %s live calls", resumed)
    except Exception:
        logger.exception("could not resume live calls")
    task = asyncio.create_task(_sweeper_loop())
    logger.info("Simple Talk API started")
    yield
    task.cancel()
    try:
        await close_redis()
    except Exception:
        pass
    await close_db()


settings = get_settings()
app = FastAPI(title="Simple Talk API", version="0.1.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list or ["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

api_router = APIRouter(prefix="/api")
api_router.include_router(auth.router)
api_router.include_router(creators.router)
api_router.include_router(calls.router)
api_router.include_router(wallet.router)
api_router.include_router(earnings.router)
api_router.include_router(admin.router)
api_router.include_router(misc.router)
api_router.include_router(model_referral.router)
api_router.include_router(chat.router)
app.include_router(api_router)

socket_app = socketio.ASGIApp(sio, other_asgi_app=app)
