# Device testing checklist

This covers the spec's *Manual / device* row: Chrome, Edge, Safari and iOS Safari, checking touch, WebGL, video playback and context recovery. It also collects the mobile benchmark numbers. Automated coverage (Jest, Playwright with SwiftShader, Playwright on a hardware GPU in Edge, Chromium and WebKit) is described in the README test matrix.

Test against the live site: **https://sebastianlyw.github.io/spatial-habitat-explorer/**

## 1. Benchmark (about 1 minute per device)

1. Open the site, plug the device in (to avoid battery throttling), and leave quality on **Auto**.
2. Open **Settings → Run device benchmark**. Don't touch the screen until it says *Done*.
3. Tap **Copy results (JSON)**. If copying is blocked, select the text box and copy it. Paste the JSON into the conversation or into `docs/benchmark/devices/<device>.json`.

The report holds load time, FPS and frame p50/p95 per scene, a cached-switch time, and the device facts (user agent, GPU renderer, DPR, viewport, cores, memory, connection). Nothing is uploaded.

## 2. Manual checks

Mark each item ✅ / ❌ / n/a per device.

| # | Check | How |
| --- | --- | --- |
| 1 | Layout | Phone: full-screen view with a bottom sheet. Tablet / desktop: three columns. |
| 2 | WebGL: all six scenes render | Open each scene from *Scenes*: map with buildings, museum, apartment splat, two panoramas, video sphere. |
| 3 | Touch: map | One-finger pan, pinch zoom, two-finger tilt. |
| 4 | Touch: mesh | Drag to orbit, pinch to zoom, tap a building part to select it (the *Selection* panel shows its name). |
| 5 | Touch: splat | Drag to look around, pinch to zoom, double-tap the floor to walk there. |
| 6 | Touch: panorama | Swipe to look around, pinch to change the field of view, tap a hotspot to jump to the other panorama. |
| 7 | Video playback | In the 360° video, tap ▶. The picture moves (not black), time advances, seek works, mute toggles, fullscreen works, and hotspots appear at their times. |
| 8 | Context recovery (simulated) | Turn on **Diagnostics** (Settings or the *Stats* tab), tap **Simulate context loss**, then tap **Restore 3D view**. The scene comes back. Repeat in mesh, splat, panorama and map. |
| 9 | Context recovery (real, mobile) | Open the splat scene, switch to several heavy apps for about a minute, then come back. Either the scene is still there, or *Restore 3D view* brings it back. |
| 10 | Errors | Turn on airplane mode, open a scene you haven't visited, and check that an error with **Retry** appears. Turn the network back on, tap Retry, and the scene loads. |
| 11 | Back / Forward | Browser back and forward move between visited scenes. |
| 12 | Reduce motion | With the OS *Reduce Motion* setting on, *Show* on a hotspot jumps instantly instead of flying. |

## 3. Reporting template

```
Device / OS / browser:
GPU (from the benchmark JSON):
Benchmark JSON: (paste)
Checks 1–12: ✅ ✅ ✅ …
Notes (anything ❌, with a screenshot if possible):
```

Results are added to the README under *Benchmark → Devices* and in the test matrix.
