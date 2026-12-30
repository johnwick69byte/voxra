# Incoming call screen

How a call reaches a creator. This replaces the delivery parts of
`INCOMING_CALL_DELIVERY_FIX.md` and `INCOMING_CALL_FIXES.md`.

## When a creator is rung

`POST /calls/initiate` rings the creator unless they are on DND, busy (ringing,
in a call, or placing one), not approved, or have instant calls off. An offline
creator is still rung through push.

## What the creator sees (Android)

| Phone | What appears |
|---|---|
| App open | In-app call screen (`app/incoming-call.tsx`) |
| Locked or screen off | Full-screen call (`IncomingCallActivity`), app running or not |
| Unlocked, in another app | Call banner with Decline and Answer |
| Android 14+, full-screen calls not allowed | Call notification with the same buttons |

The banner while using another app is Android's rule, and WhatsApp follows it
too: only the phone's own state decides between banner and full screen.

iPhone still gets a normal notification that opens the call when tapped. A real
iPhone call screen needs CallKit with VoIP push, which is not built.

## Rules worth knowing before changing this

- **One notification owns the ring.** Sound, vibration, looping and the timeout
  all belong to it, so nothing can keep ringing after it is cancelled. The
  full-screen activity plays no sound.
- **Accept opens an activity directly.** Android 12+ blocks an activity started
  from a broadcast receiver behind a notification.
- **The app takes a ring only when it is ready**: MainActivity resumed and the JS
  listeners attached (`IncomingCallAppState`). Otherwise the native ring shows.
- **Answering on a locked phone needs no unlock.** The app stays above the lock
  screen only while that call is on screen (`setReceivedCallOnScreen`).
  The call itself is described in [CALLS_AND_PIP.md](CALLS_AND_PIP.md).
- **Only one outcome wins on the server.** Decline, cancel and timeout go through
  `_finish_ring`; accept has its own atomic update. A loser notifies nobody.
- **The sound is fixed per channel.** To change it, bump `CHANNEL_ID` in
  `IncomingCallNotifier.kt`.

## Release

1. Deploy the API first. It works with app versions already installed.
2. Build a new app version. The call screen is native code.
3. In Play Console, App content, declare full-screen intent use as **calling**.
   Without it, Android 14+ turns the permission off for new installs. Creators
   are asked in the app to turn it on when it is off.

## Check on real phones

Use two phones, with the creator on Android. Include one Xiaomi, Oppo, Vivo or
Realme: these can block calls to a closed app until Autostart is allowed, and
Xiaomi also has a "Show on Lock screen" permission.

1. App open: in-app screen rings; Accept connects; Decline stops the caller.
2. Locked, app swiped away: full screen rings on repeat; Accept connects both
   sides without unlocking; after hanging up the phone is locked again.
3. Unlocked in another app: the banner's Answer and Decline both work.
4. Caller hangs up while ringing: the ring stops within a few seconds.
5. No answer: the ring stops after 45 seconds on both phones.
6. DND on: the caller is told, and nothing rings.
7. Log out, then call that creator: the phone stays silent.
