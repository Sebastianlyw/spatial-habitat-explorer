# Coordinate systems, units and axes

All lengths are **metres** and all angles in manifests are **degrees**. Implementation: `packages/viewer-core/src/geo.ts` and `spherical.ts`, covered by unit tests in `packages/viewer-core/src/__tests__/`.

## Geographic (Cesium scenes)

- **WGS84 ellipsoid** (a = 6 378 137 m, f = 1/298.257223563). `longitude` is −180..180 °E and `latitude` is −90..90 °N. The schema enforces both ranges.
- `height` is metres above the **ellipsoid**, not above mean sea level and not above terrain. Without an ion token there is no terrain, so height 0 sits on the ellipsoid surface.
- Camera: `heading` is clockwise from north, `pitch` is negative when looking down, `roll` follows Cesium's convention.
- **Distance tool:** Vincenty inverse geodesic on WGS84, ignoring heights. It falls back to a great-circle distance for near-antipodal points. Tested against the textbook Flinders Peak → Buninyong case (54 972.271 m).

## Local ENU frames (geo-anchoring)

A geographic anchor `{longitude, latitude, height}` defines a local **East-North-Up** frame. `enuToEcefMatrix(origin)` returns the column-major 4×4 ENU → ECEF transform that is used as the Cesium `modelMatrix` for the 3D Tiles district and the anchored museum GLB. `headingDeg` rotates a model clockwise from north about Up.

glTF is **Y-up, right-handed**, with the model's front facing +Z. The mapping is:

| glTF | ENU |
| --- | --- |
| +X | East |
| +Y | Up |
| −Z | North |

So `gltfToEnu([x, y, z]) = [x, −z, y]` and `enuToGltf([e, n, u]) = [e, u, −n]`. The tile generator (`tools/generate-assets.mjs`) uses this mapping. CesiumJS applies the matching Y-up → Z-up correction when it loads glTF content.

The demo district origin is lon 174.7555°, lat −36.8405°, h 0. This is a real coordinate, but the buildings are **fictional**: the scene is not a survey of that place.

## Local scenes (mesh, splat)

- Three.js scenes use the glTF frame: Y-up, metres, right-handed. `camera.position` and `target` in manifests are in model units.
- The splat (`scan-01`) is the SuperSplat capture with a 180° rotation about Z (`options.rotation: [0, 0, 180]`) applied at load, because the source PLY is Y-down. Hotspot and camera coordinates in the manifest are **after** this rotation. `options.floorY` (−0.2 m) is the horizontal proxy plane used for "walk to" and the collision clamp (eye height ≥ floorY + 0.25 m). It is not a real surface reconstruction.
- These scenes are **not registered** to the geographic frame (`registration: "independent-example"`).

## Spherical (panorama, video)

- `yaw` is degrees clockwise from the image centre seen from above, so yaw 0 looks along −Z at the centre of the equirectangular image (u = 0.5) and yaw +90° looks along +X (u = 0.75). `pitch` is degrees with +90 straight up.
- `yawPitchToDirection` and `yawPitchToEquirectUv` convert between the two. The inward sphere (`createInwardSphere`) is mirrored in X and rotated so that the panorama is not mirrored when viewed from inside. A unit test checks this.
- `fov` is the vertical field of view, 30–100°.
- A video hotspot is visible while `startTime ≤ t < endTime`, in seconds of media time.
