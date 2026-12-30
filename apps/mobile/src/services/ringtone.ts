import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from "expo-audio";
import { Asset } from "expo-asset";

let active: AudioPlayer | null = null;
// Loading is async. Stopping while a sound still loads must win, or the ring
// would start after the call was already answered and never stop.
let request = 0;

/** What the caller hears, and the ring the creator hears. Both are bundled. */
const SOUNDS = {
  ringback: require("../../assets/sounds/ringing.mp3"),
  // Same sound as the native ring, so a call sounds the same everywhere.
  incoming: require("../../assets/sounds/sound_effect.mp3"),
};

export async function playRingtone(loop = true, sound: keyof typeof SOUNDS = "ringback") {
  try {
    await stopRingtone();
    const mine = request;
    // Pre-load the asset
    await Asset.fromModule(SOUNDS[sound]).downloadAsync();
    await setAudioModeAsync({
      playsInSilentMode: true,
      shouldPlayInBackground: true,
      interruptionMode: "duckOthers",
    });
    if (mine !== request) return;
    const player = createAudioPlayer(SOUNDS[sound]);
    player.loop = loop;
    player.volume = 0.9;
    player.play();
    active = player;
  } catch (e) {
    console.warn("[ringtone] play failed", e);
  }
}

export async function stopRingtone() {
  request += 1;
  try {
    if (active) {
      active.pause();
      active.release();
      active = null;
    }
  } catch {
    active = null;
  }
}