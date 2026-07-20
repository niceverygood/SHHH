# SHHH! Store Page Pack

Steam store page and trailer prep for the current build.

For external outreach copy, creator briefing, and streamer-facing wording, use [PRESS_KIT.md](PRESS_KIT.md).

## One-Line Hook

Voice-powered co-op stealth comedy: whisper to creep, talk to move, shout to dash, and try not to laugh because every sound summons Miss Shhh.

## Short Description

SHHH! is a 1-4 player co-op stealth comedy where your microphone volume is your engine. Sneak through a late-night library, steal books and a golden globe, and survive the librarian monster who hears every whisper, shout, crash, and laugh.

## Korean Short Description

《쉿!》은 마이크 볼륨이 이동 동력이 되는 1-4인 협동 잠입 코미디입니다. 심야 도서관에서 책과 황금 지구본을 훔쳐 나오세요. 단, 속삭임, 고함, 충돌음, 웃음소리까지 모두 미스 쉿을 부릅니다.

## Long Description Draft

In SHHH!, your voice is not chat. It is movement.

Hold WASD to choose a direction, then hum, speak, or shout to push your character forward. Quiet voices move slowly and safely. Loud voices burst forward, carry heavy loot, and create huge noise rings that pull Miss Shhh toward the loudest player.

The comedy comes from the trap everyone brings into the room: the microphone is always listening. If the team panics, laughs, screams, argues over the golden globe, or gets exposed by the parrot, the game turns that noise into danger.

Steal six light books, coordinate a group shout to lift the golden globe, and haul it to the exit before time runs out. Getting caught is not a fail state. Miss Shhh stamps you with "RETURNED", throws you out, and makes you hum-walk back from the entrance while everyone else tries not to make it worse.

## Feature Bullets

- Voice as propulsion: whisper, talk, and shout change your speed in real time.
- Always-open microphone volume only: raw voice audio never leaves your device.
- Co-op stealth comedy for 1-4 players with room codes and browser/desktop-friendly flow.
- Noise rings make the danger readable for players and viewers.
- Server-authoritative Miss Shhh reacts to the loudest recent sound.
- Clip-ready incidents: parrot playback, domino shelves, breaking plants, thrown-book decoys, risky deposits, near misses, and golden globe disasters.
- Playtest tools built in: fake mic mode, bots, telemetry logs, spike detection, end-screen clip reports, and upload-ready title/caption/cut packages.

## Store Tags To Try

- Co-op
- Multiplayer
- Stealth
- Comedy
- Party Game
- Voice Control
- Online Co-Op
- Physics
- Funny
- Horror Comedy

Avoid presenting it as pure horror. The current build reads best as co-op comedy with spooky pressure.

## Screenshot Shot List

Capture all images at 1920x1080 if possible. Use `?demo=1&map=office` for fast setup and `?summary=1` for the result screen.

Automated capture:

```bash
npm run store:capture
```

Outputs:

- `tmp/store-captures/*.png`
- `tmp/store-captures/manifest.json`

`npm run release:audit` fails when this manifest is missing or older than the current capture script, client source, shared map/rules, or public visual assets. `npm run release:ready` runs `store:capture` automatically before the audit; run `npm run store:capture` directly only when you want to refresh screenshots without the full release gate.

Current automated set:

- `01-lobby-invite-ready.png`: lobby, map cards, ready state, invite packet, and first 20-second plan.
- `02-hud-noise-rings.png`: in-game HUD with volume meter, noise rings, objective card, radar, and Miss Shhh pressure.
- `03-miss-shhh-chase.png`: loud shout pressure with Miss Shhh reacting to sound.
- `04-golden-globe-coop.png`: golden globe objective and co-op carry pressure.
- `05-help-rules.png`: quick rules overlay explaining voice propulsion, noise, and globe teamwork.
- `06-returned-stamp-arrest.png`: arrest/RETURNED moment with the humiliating comeback state visible.
- `07-result-clip-report.png`: end screen showing clip report, upload package, experiment read, awards, and survey quick picks.

Set `STORE_CAPTURE_BASE_URL=https://<deployed-url>` to capture a deployed server instead of the local temporary server.

1. Lobby with map cards, ready state, invite packet, and first 20-second plan.
2. In-game HUD with volume meter, noise rings, objective card, radar, and Miss Shhh rage bar.
3. A loud shout moment showing a large red noise ring and Miss Shhh investigating.
4. Golden globe carry with multiple players clustered around the loot.
5. A disaster moment: domino shelves, vase break, or globe drop with the highlight card visible.
6. Arrest spectacle with the RETURNED stamp.
7. End screen showing clip report, upload package, experiment read, awards, and survey quick picks.

## Trailer Structure

Target length: 55-75 seconds.

0-5s: Title and hook  
"Your voice is the controller."

5-15s: Explain movement  
Show quiet hum movement, normal talking movement, then shout dash with growing noise rings.

15-28s: Explain danger  
Show Miss Shhh hearing sound, investigating, and chasing the loudest player.

28-42s: Co-op chaos  
Show book deposits, risky deposit bonus, thrown-book decoy, parrot exposure, and domino accident.

42-58s: Golden globe climax  
Show group shout lift, carry warning, globe drop or successful truck deposit.

58-70s: Results and replayability  
Show end-screen clip report, awards, and "one more run" framing.

End card:  
"SHHH! Wishlist now" / "Mic volume only. Raw voice never leaves your device."

## Capsule Art Direction

Key image:

- Four small thieves in a top-down library/officelike space.
- One player is shouting with a visible noise ring.
- Miss Shhh looms from the side with a finger-to-lips silhouette.
- Golden globe and books as readable loot icons.
- Tone: bright panic, not grim horror.

Readable text:

- Main capsule: `SHHH!`
- Small capsule must still read as `SHHH!` with a clear "shush" motif.

Avoid:

- Dark generic horror hallway.
- Microphone as the only visual.
- Realistic gore or monster violence.
- Overly serious stealth-military language.

## GIF/Shorts Ideas

- "Laughing makes the monster faster" clip: a near miss followed by group spike.
- "The parrot remembered what you said" clip: setup, delay, exposure.
- "Golden globe group scream" clip: lift, carry wobble, drop.
- "Risky deposit" clip: player banks a book while Miss Shhh is nearby.
- "RETURNED stamp" clip: arrest freeze, stamp, throw, hum-walk back.

## Store Page QA

- The first sentence must mention voice-powered movement.
- The privacy sentence must be visible before or near the feature list.
- At least one screenshot must show the volume meter and noise ring together.
- At least one screenshot must show co-op objective pressure, not just UI.
- End screen screenshot should show the clip report because it proves the game is designed for replayable moments.
- Do not promise Steam invite integration until `steamworks.js` or equivalent is actually shipped.
