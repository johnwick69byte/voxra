# Live calls, the small window and picture-in-picture

There is no call screen route. A call lives in `apps/mobile/src/services/callSession.ts`
and `CallOverlay` (rendered once, in `app/_layout.tsx`) draws it over whatever screen is open.

| Part | File |
| --- | --- |
| Media, billing tick, socket events, hang up | `src/services/callSession.ts` |
| State the UI reads | `src/store/callSessionStore.ts` |
| Full screen, small window, picture-in-picture | `src/components/call/CallOverlay.tsx` |
| Buttons, gifts, sound picker, low balance | `src/components/call/CallControls.tsx` |
| Ongoing-call notification and foreground service | `src/services/CallForegroundService.ts` |
| Picture-in-picture, ear sensor, app visibility (Android) | `plugins/incoming-call/java/CallWindow.kt` |

## Rules to keep

- Start a call only through `openCallScreen`. One call can exist at a time.
- Do not unmount or re-key the video views when the window changes shape. Agora detaches the
  video from the old view, and the person sees black.
- The camera is off whenever the app cannot be seen. It stays on in picture-in-picture.
- Wrap anything that opens another app or browser during a call in `withoutPip`.
- Recharges go through `src/services/recharge.ts`, which remembers an unconfirmed payment.

## Before the Play Store release

The ongoing call runs as a foreground service of type `phoneCall|microphone`. In Play Console,
App content, Foreground service permissions, declare both. Google asks for a short video of a
call that continues while the app is in the background.

These are native changes, so they need a new build. An over-the-air update is not enough.

## Test on a phone

1. Audio call, press Home, wait 5 minutes. Sound continues and the notification shows the time.
2. Tap End call on that notification. The call ends for both people.
3. Video call, press Home. A floating video appears. Android 8 to 11 and 12+ use different code, so try one of each.
4. In a video call press Back. The video shrinks. Drag it, open the wallet, then tap it to return.
5. With under two minutes of balance left, tap Add money, pay, and return. The call never drops.
6. Hold the phone to your ear in an audio call. The screen turns off, and comes back.
7. Connect Bluetooth earphones and tap Speaker. Phone, Speaker and Bluetooth are offered.
8. Answer from the lock screen, then make the call small. The app behind it must not show while locked.
9. Turn the camera off on one phone. The other shows the photo instead of a frozen picture.
10. Open login, withdraw, support and gift amount, and type. The keyboard must not cover the field.
