# Deploy Simple Talk API on Render

**Live API:** https://voxra-dkfe.onrender.com  
**API prefix:** https://voxra-dkfe.onrender.com/api  
**Health:** https://voxra-dkfe.onrender.com/api/healthz

## Render Dashboard → Environment (must set)

| Key | Value |
|-----|--------|
| `BACKEND_URL` | `https://voxra-dkfe.onrender.com` |
| `PAYQ_USER_TOKEN` | merchant API token from the PayQ dashboard (secret) |
| `PAYQ_WEBHOOK_SECRET` | separate Webhook Secret from PayQ API Setup (secret) |
| `PAYQ_RETURN_URL` | `https://voxra-dkfe.onrender.com/api/wallet/recharge/return` (optional; this is the fallback) |
| `ENVIRONMENT` | `production` |
| `ALLOW_ADMIN_BOOTSTRAP` | `false` (set `true` only once to create first admin, then off) |
| `DEV_OTP_CODE` | unused — the dev OTP `7723` is hardcoded in `auth_service.py` and works in all environments |
| `CORS_ORIGINS` | `http://localhost:5173,http://localhost:8081,http://127.0.0.1:5173` + your admin host if hosted |
| `SOCKETIO_CORS_ORIGINS` | `*` |
| `FIREBASE_CREDENTIALS_PATH` | `/etc/secrets/firebase-adminsdk.json` (if using Secret File) |

Also ensure these match your local `.env`: Mongo, Upstash Redis (`REDIS_URL` and/or Upstash REST pair), JWT secrets, Agora, MessageCentral, ImageKit, and PayQ.

After changing env vars → **Manual Deploy** / restart the service.

## Razorpay
Optional, next to PayQ. See [RAZORPAY_PAYMENTS.md](RAZORPAY_PAYMENTS.md) for its variables and the switch.

## PayQ webhook
Set this URL in the PayQ dashboard: `https://voxra-dkfe.onrender.com/api/wallet/recharge/webhook`
The same page's **Webhook Secret** must be stored as `PAYQ_WEBHOOK_SECRET`.

## Clients (already updated locally)
- Mobile: `EXPO_PUBLIC_API_URL=https://voxra-dkfe.onrender.com/api`
- Admin: `VITE_API_URL=https://voxra-dkfe.onrender.com/api`

Restart Expo / rebuild admin after env changes.

## Notes
- Free Render services sleep when idle; first request can take ~30–60s.
- Never commit `.env` or `firebase-adminsdk.json`.
- **Rate limiting:** when Redis is unavailable the limiter falls back to an in-process
  dict. This is safe on a single instance but is bypassable across multiple
  instances and resets on restart. Keep Redis configured in production if you
  ever scale beyond one instance.
