# SHHH! Cohesive Asset Pack

This folder contains a cohesive prototype art pass for the SHHH! graybox build.
The style target is flat top-down 2D library comedy: neutral gray geometry, thick readable outlines, bright signal colors, and only the prototype juice needed for playtesting.

## Key Files

- `design-tokens.json`: shared palette tokens.
- `asset-manifest.json`: generated file list with kind, size, and tags.
- `docs/style-guide.png`: visual style guide.
- `docs/asset-contact-sheet.png`: browse sheet for the whole pack.

## Folder Map

- `characters/players`: 4 player colors, 4 directions, core play states.
- `characters/librarian`: Miss Shhh states for patrol, investigate, arrest, and feedback.
- `characters/bots`: server bot stand-ins.
- `loot`: book variants and golden globe states.
- `props`: shelves, domino rows, parrot states, furniture, truck, doors, windows.
- `map`: floor, wall, and zone markers.
- `vfx`: noise rings, impacts, squawk, dash, respawn, arrest stamp frames.
- `ui`: icons and fixed-size overlay components.
- `screens`: lobby/calibration/end-summary/playtest backgrounds.

## Tone Rules

- Keep gameplay readability above polish.
- Use player colors only for ownership and immediate feedback.
- Use red only for shout, arrest, collision danger, and stamp impact.
- Use cyan for microphone/privacy/whisper/respawn safety.
- Use yellow/amber for loot, timer, score, and lift readiness.
- Avoid horror darkness, realistic rendering, or decorative clutter.
