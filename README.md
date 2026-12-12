# Glass Home

iOS-style (frosted glass, Hue-like room cards) Home Assistant dashboard. Builds itself from floors, areas and entities. No dependencies.

## Iterate fast (no HA needed)
```
cd ~/Documents/GitHub/lordoscar/hassue && python3 -m http.server 8000
```
Open http://localhost:8000/preview.html (phone devtools mode). Edit `hassue.js`, reload. Mock data is in `preview.html`.

## Install in Home Assistant (HACS)
1. HACS > three-dot menu > Custom repositories > add `lordoscar/hassue`, category **Dashboard**.
2. Download Hassue in HACS. It registers the resource `/hacsfiles/hassue/hassue.js` (JavaScript module); add it manually under Settings > Dashboards > Resources if missing.
3. Settings > Dashboards > Add dashboard > New from scratch. Open it, three-dot menu > Edit > Raw configuration editor, replace content with:
```yaml
strategy:
  type: custom:glass-home
```
4. Hard-refresh the browser or force-close the companion app.

## Releasing an update
Commit, push, then `gh release create vX.Y.Z --generate-notes`. HACS shows the update; click it and hard-refresh.

Tip: hide the HA header/sidebar per dashboard with the "Kiosk mode" HACS add-on, or in the app via full-screen.

## Behaviour
- Rooms with devices only. Entity area = entity area, else its device's area.
- Room card: light colours become the gradient; switch turns all room lights on/off; slider dims.
- Room view: sensors as chips (temp, humidity, motion, open doors/windows), then lights, switches, media players, climate, covers, fans, locks. Tap an icon or chip for the HA more-info dialog.
- Native feel: bottom tab bar (Home / Lights / Media / Energy), slide transitions, left-edge swipe to go back, collapsing large title, press feedback, no rubber-band or text selection, sheet exit animations, loading skeleton.
- Follows the HA light/dark theme setting. Reopening within 30 minutes returns to the same room/tab and scroll position.

## Use your real HA data in the preview
1. Open your HA in a browser, press F12 (console), paste `export-mock.js`. If the browser blocks pasting, type `allow pasting` first.
2. Move the downloaded `mock.json` into `the repo folder (it is git-ignored)`.
3. Reload `preview.html`. It uses `mock.json` when present, else the built-in fake data.

`mock.json` holds your real entity names and states. Keep it local, never commit or share it.
