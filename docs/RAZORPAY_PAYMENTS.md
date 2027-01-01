# Razorpay recharge integration

Razorpay Standard Checkout runs next to PayQ. PayQ stays the gateway for
everyone until `PAYMENT_GATEWAY` is switched. Every order stays with the gateway
that created it, so switching either way never strands a payment.

## Who uses Razorpay

| Setting | Effect |
|---|---|
| Keys missing | Nobody. |
| `RAZORPAY_TESTER_PHONES` | These numbers always use Razorpay. |
| `PAYMENT_GATEWAY=razorpay` and live keys | Everyone. |
| `PAYMENT_GATEWAY=razorpay` and test keys | Testers only. Everyone else stays on PayQ. |

The app needs no update. It opens the `payment_url` the server returns, and for
Razorpay that is a page on this server.

## Flow

1. `POST /api/wallet/recharge/initiate` stores a `RECHARGE_PENDING` transaction
   and returns a signed link to `/api/wallet/recharge/razorpay/checkout`.
2. The page calls `POST …/razorpay/create-order`. The amount comes from the
   stored transaction, never from the browser. The link works for 30 minutes.
3. The Razorpay window opens. On success the page sends the payment id, order id
   and signature to `POST …/razorpay/verify-payment`.
4. The server checks the HMAC-SHA256 signature, then asks Razorpay for the
   order's payments. Only a captured INR payment of the exact amount is credited.
   An authorized payment is captured first.
5. Settlement is the same code as PayQ: 94% to the wallet, 6% commission, once.

If the browser closes early, the webhook or the two-minute reconciler settles
the payment.

| Response | Meaning |
|---|---|
| 400 | Missing fields, bad signature, or an expired or finished order |
| 401 from `create-order` | Razorpay rejected the API keys |
| 401 from `webhook` | Wrong webhook signature |
| 403 | The checkout link was changed |
| 500 | Razorpay returned an error or could not be reached |

## Configuration

Set these on Render, never in git:

```dotenv
RAZORPAY_KEY_ID=<key id>
RAZORPAY_KEY_SECRET=<key secret>
RAZORPAY_WEBHOOK_SECRET=<a secret you choose on the webhook page>
RAZORPAY_TESTER_PHONES=<mobile numbers, comma separated>
```

In the Razorpay dashboard add a webhook to
`https://<api host>/api/wallet/recharge/razorpay/webhook` with the events
`payment.captured`, `payment.authorized` and `order.paid`. Test and live mode
have separate webhooks.

## Testing with test keys

Test payments are fake money, so they are verified but **not** added to the
wallet. Otherwise a tester could spend them on a creator, who could withdraw
real money. The return page says "Test payment successful". To see the wallet
change, set `RAZORPAY_CREDIT_TEST_PAYMENTS=true` on a development database only.

1. Sign in with a tester number and tap an amount in Wallet.
2. Choose Netbanking and any bank, then **Success** on the demo bank page.
3. Repeat with **Failure**, and once by closing the window.
4. Sign in with any other number and check that PayQ still opens.

## Switching

1. Set the live keys and the live webhook secret. Keep `PAYMENT_GATEWAY=payq`.
2. Make a real ₹50 recharge from a tester number. ₹47 should arrive.
3. Set `PAYMENT_GATEWAY=razorpay`. To go back, set it to `payq`.

Keep the PayQ settings in place after the switch until old PayQ orders are done.
