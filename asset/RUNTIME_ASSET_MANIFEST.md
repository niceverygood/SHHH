# Runtime Asset Manifest

Selected runtime files were extracted from Synty packages owned by the project owner. The full
packages stay outside `client/public`; only the models used by the game are shipped.

## POLYGON Office

- Source: `POLYGON_Office_SourceFiles_v4`
- Runtime: `client/public/models/synty/*.fbx`
- Texture: `client/public/models/synty/PolygonOffice_Texture_01_A.png`

## POLYGON City

- Source: `POLYGON_City_Unity_2022_3_v1_12_3.unitypackage`
- Runtime: `client/public/models/synty/city/`
- Selected content: return van, security camera, boxes, trash bag, traffic cone, barrier, bench,
  street light, fire escape, and manhole

## POLYGON Nature

- Source: `POLYGON_Nature_Unity_2022_3_v1_2_0.unitypackage`
- Runtime: `client/public/models/synty/nature/`
- Selected content: round tree, pine tree, bush, grass, rock, and fence

`SIMPLE People` and `SIMPLE FX` were inspected but are not shipped because their proportions and
Unity-specific setup do not match the current POLYGON/Three.js runtime.

Do not redistribute the source packs or these files as standalone assets. Confirm the current Synty
license before publishing outside the compiled game.
