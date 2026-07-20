# SHHH! Press and Creator Kit

Use this when sending the game to streamers, playtesters, journalists, or friends who need the premise fast.

## Quick Pitch

SHHH! is a 1-4 player co-op stealth comedy where microphone volume is movement power. Whisper to creep, talk to move, shout to dash or lift heavy loot, and try not to laugh because every sound attracts Miss Shhh.

## Korean Quick Pitch

《쉿!》은 마이크 볼륨이 이동 동력이 되는 1-4인 협동 잠입 코미디입니다. 속삭이면 천천히, 말하면 전진, 고함치면 대시하거나 무거운 전리품을 들 수 있습니다. 문제는 웃음소리까지 미스 쉿을 부른다는 점입니다.

## What Makes It Clip-Friendly

- The control scheme is immediately legible: voice volume creates movement and danger at the same time.
- The microphone is always open, so laughter and panic become gameplay.
- Noise rings make cause and effect readable on video.
- Miss Shhh punishes the loudest recent sound, creating natural blame and comedy.
- Getting caught is funny instead of final: players are stamped "RETURNED", thrown out, and must hum-walk back.
- The end screen automatically lists clip candidates, shorts cut ranges, and an upload-ready title/caption/hashtag package.

## Privacy Line

Raw voice audio never leaves the player's device. The game only sends a normalized microphone volume value from 0 to 1.

## Test Requirements

- Desktop Chrome or Edge for browser tests.
- Windows desktop build for Steam-style tests.
- Headphones required. Speakers can leak Discord audio into the microphone and create false noise.
- Discord or another external voice call is required. The game does not include voice chat.
- 2-4 players recommended. Solo and bots are useful for smoke tests, not final fun validation.

## 30-Second Host Briefing

Read this before a session:

> Your voice is the engine. Hold WASD for direction, then hum or talk to move. Shouting gives speed and helps lift the golden globe, but all sound attracts Miss Shhh. Laughing counts as sound. Books are solo loot. The golden globe needs teamwork. Raw voice is not sent anywhere, only volume.

Korean:

> 목소리가 엔진입니다. WASD로 방향을 잡고 허밍하거나 말하면 움직입니다. 고함치면 빠르고 지구본도 들 수 있지만, 모든 소리가 미스 쉿을 부릅니다. 웃음도 소리입니다. 책은 혼자, 지구본은 같이 가져갑니다. 원본 음성은 전송하지 않고 볼륨 수치만 씁니다.

## Recommended Capture Flow

1. Start in the lobby and show the invite packet, ready state, and selected map.
2. Show the volume meter and first movement attempt.
3. Make one player shout so the noise ring becomes obvious.
4. Let Miss Shhh investigate or chase.
5. Force a co-op moment around the golden globe.
6. Capture one accident: parrot, domino, vase, thrown book, risky deposit, or globe drop.
7. End on the result screen with clip report, upload package, and experiment read visible.

For automated stills:

```bash
npm run store:capture
```

Generated files are written to `tmp/store-captures`.

## Suggested Stream Title Ideas

- We tried a stealth game where laughing gets you caught.
- This co-op game uses your voice as the controller.
- We had to whisper to move and failed immediately.
- The monster hears Discord chaos.
- The parrot exposed us 10 seconds later.

## Suggested Short Captions

- "Laughing is a stealth mistake."
- "Voice chat became the control scheme."
- "The louder we panicked, the faster she came."
- "The game heard the joke and punished us."
- "We dropped the golden globe because someone stopped talking."

## Do Not Overpromise

- Do not describe it as a finished AAA stealth game.
- Do not promise in-game voice chat.
- Do not promise Steam friend invites until Steamworks integration exists.
- Do not imply raw microphone audio is uploaded or recorded by the server.
- Do not sell it as pure horror. The intended tone is bright panic and co-op comedy.

## Links To Prepare Before Outreach

- Play URL or Steam branch access:
- Discord call link:
- Bug/report form:
- Trailer or short clip:
- Store screenshots folder:
- Contact email:

## Post-Session Ask

Ask every group:

1. Was there a moment you would send to a friend as a clip?
2. Did the voice-powered movement become funny or annoying?
3. Did the privacy explanation feel clear?
4. Would you voluntarily play one more round?
5. Which moment should the trailer open with?
