# Open Dreame Vacuum Card

A free, open-source, Dreamehome-app style Lovelace card for Dreame robot vacuums running on the
[Tasshack/dreame-vacuum](https://github.com/Tasshack/dreame-vacuum) Home Assistant integration:
live map with room / zone / spot / go-to cleaning, one-tap Genius or Manual cleaning, the base station,
consumables, every setting and the cleaning history in one card.

<p>
  <img src="docs/screenshots/phone-light-clean.png" width="260" alt="Clean tab, phone, light">
  <img src="docs/screenshots/phone-dark-where.png" width="260" alt="Where to clean sheet, phone, dark">
  <img src="docs/screenshots/phone-light-base.png" width="260" alt="Base tab, phone, light">
</p>

All screenshots come from the mock test harness with a synthetic placeholder floor plan and made-up
data. Icons are the same Material Design Icons Home Assistant draws.

- Lovelace type: `custom:open-dreame-vacuum-card`
- One ES module (`dreame-vacuum-card.js`), vanilla custom element, no build step, no external imports.
- It does not replace or remove the integration's own bundled card (`custom:dreame-vacuum-card`); the
  two use different element names and can be loaded side by side.

## Requirements

- Home Assistant with the [Tasshack/dreame-vacuum](https://github.com/Tasshack/dreame-vacuum)
  integration (`dreame_vacuum`) set up for your robot, with its map camera enabled for the map features.
- Tested with Home Assistant 2026.12 and dreame-vacuum v2.0.5 on a **Dreame X60 Max Ultra Complete**.
  Other robots supported by the integration should work: everything is derived from the configured
  vacuum entity, and controls whose entities don't exist on your model are simply hidden.

## Install

### HACS (custom repository)

1. HACS → ⋮ → **Custom repositories** → add `https://github.com/kanstantsin-chernik/dreame-vacuum-card`,
   type **Dashboard**.
2. Find **Open Dreame Vacuum Card** in HACS and **Download** it.
3. Reload the browser (or the Companion app).

### Manual

1. Download `dreame-vacuum-card.js` from the
   [latest release](https://github.com/kanstantsin-chernik/dreame-vacuum-card/releases/latest).
2. Copy it to `/config/www/dreame-vacuum-card.js`.
3. **Settings → Dashboards → ⋮ → Resources → Add resource**: URL `/local/dreame-vacuum-card.js`,
   type **JavaScript module**. (YAML alternative: `frontend: extra_module_url: [/local/dreame-vacuum-card.js]`
   in `configuration.yaml`, then restart.)
4. Reload the browser. After updating the file later, add or bump a `?v=` suffix on the resource URL
   (e.g. `/local/dreame-vacuum-card.js?v=1.1.7`) so phones don't keep a cached copy.

### Add the card

```yaml
type: custom:open-dreame-vacuum-card
entity: vacuum.<your_robot>
```

It also shows up in the dashboard card picker as *Open Dreame Vacuum Card*. It works best as the only
card of a **panel** view or in a wide section.

## Configuration

```yaml
type: custom:open-dreame-vacuum-card
entity: vacuum.my_robot                # required
name: Robbie
map_camera: camera.my_robot_map
default_tab: clean
tabs: [clean, rooms, station, care, settings, history]
map_modes: [rooms, zone, spot, goto]
manual_suction: strong
manual_water: 20
show_map: true
confirm: true
entities:
  sensor.battery_level: sensor.my_battery
```

| Option | Default | Description |
|---|---|---|
| `entity` | required | The `vacuum.*` entity of the robot. |
| `name` | device name | Title in the header. |
| `map_camera` | `camera.<robot>_map` | Map camera to draw and tap on. |
| `default_tab` | first of `tabs` | Tab shown first. |
| `tabs` | all | Which tabs to show and in what order: `clean`, `rooms`, `station` (Base), `care`, `settings`, `history`. |
| `map_modes` | `[rooms, zone, spot, goto]` | Map modes offered on the Clean tab. |
| `manual_suction` | one level above `standard` | Suction option the **Manual** button sets (e.g. `strong`, `turbo`). |
| `manual_water` | ~60 % of the wetness range | **Manual** water: a `number.*_wetness_level` value, or a `mop_pad_humidity` option on robots without the wetness number. |
| `show_map` | `true` | Hide the map (controls only). |
| `confirm` | `true` | Confirmation dialogs for consumable resets, draining, base self-repair, base cleaning and fast mapping. |
| `entities` | — | Override any sibling entity, keyed `"<domain>.<suffix>"`, e.g. `sensor.battery_level: sensor.my_battery`. |

Sibling entities are found by prefix: `<domain>.<vacuum object id>_<suffix>` (for `vacuum.my_robot`,
the battery is `sensor.my_robot_battery_level`). If an entity was renamed, the card falls back to the
vacuum device's entities by the integration's `translation_key`, and `entities:` covers anything else.

## Features

### Clean

<img src="docs/screenshots/phone-light-clean.png" width="240" alt="Clean tab"> <img src="docs/screenshots/phone-light-manual.png" width="240" alt="Manual mode"> <img src="docs/screenshots/phone-light-where.png" width="240" alt="Where to clean">

- **Header**: name, detailed state (*Washing*, *Sweeping and mopping*…), status, current room, battery,
  and during a run the cleaned area, time and progress. Error banner and warnings (low water,
  maintenance due) with a *Clear* button.
- **Live map** from the map camera. The image is preloaded and swapped only when it changes.
- **Start / Pause / Resume, Stop, Dock, Locate**. Your robot's own shortcuts appear when there are any.
- **Genius | Manual** pills:
  - *Genius* sets CleanGenius to *Deep cleaning*.
  - *Manual* turns CleanGenius off, then sets suction one level above Standard and mop wetness to about
    60 % of its range (configurable with `manual_suction` / `manual_water`). The card waits for each
    setting to become available after CleanGenius changes, and skips settings that already match.
    A small *Fine-tune* link opens suction, wetness, route and customized cleaning.
- **Vac & Mop | Mop after** pills: in Genius they set `cleangenius_mode`, in Manual `cleaning_mode`.
  Switching Genius ↔ Manual re-applies your choice to the other entity.

### Choosing where to clean

- **Rooms** (default map mode): tap rooms on the map to preselect them; tap order is the cleaning order.
  **Start cleaning** opens a *Where to clean?* sheet: **Whole home** (`vacuum.start`) or a multi-select
  room list with passes (Default, 1×–3×), which sends `dreame_vacuum.vacuum_clean_segment`.
- **Zone**: drag up to 5 rectangles on the map (× removes one) → `dreame_vacuum.vacuum_clean_zone`.
- **Spot**: tap a point → `dreame_vacuum.vacuum_clean_spot`.
- **Go to**: tap a point → `dreame_vacuum.vacuum_goto`.
- Map taps are converted to robot coordinates with the three `calibration_points` the integration
  publishes on the map camera (an affine transform). Rooms are hit-tested against the camera's `rooms`
  boxes; when boxes overlap, the card looks at the map image's colours around the tap to pick the room.
- A map switcher appears when the robot has more than one saved map.

### Rooms, Base, Care, Settings, History

<img src="docs/screenshots/phone-light-rooms.png" width="190" alt="Rooms tab"> <img src="docs/screenshots/phone-dark-base.png" width="190" alt="Base tab"> <img src="docs/screenshots/phone-light-care.png" width="190" alt="Care tab"> <img src="docs/screenshots/phone-dark-settings.png" width="190" alt="Settings tab"> <img src="docs/screenshots/phone-light-history.png" width="190" alt="History tab">

- **Rooms**: per-room cleaning mode, suction, mop humidity, wetness, passes, route, order, floor
  material and direction, visibility.
- **Base**: wash mop, dry / stop drying, empty dustbin, clean base, drain or empty the water tank, base
  self-repair; a status tile per station sensor (problems in red), drying progress, and every base setting.
- **Care**: each consumable's % and time left with a coloured bar, and a reset button with confirmation.
- **Settings**: grouped switches, selects, numbers and times (Cleaning, Obstacles & AI, DND & sound,
  Device); a *More* group holds anything else the integration exposes. Map buttons (fast mapping, map
  backup, reload shortcuts).
  A *Reload integration* button at the top (admins only, with confirmation) reloads the integration when it gets stuck
  (it reloads the vacuum's config entry by id, found through its device; no command is sent to the robot).
- **History**: last cleaning, totals, the 10 most recent runs (*Show all* expands) and a map viewer per run
  when the camera exposes `cleaning_history_picture`.

### Desktop

<img src="docs/screenshots/desktop-light-clean.png" width="49%" alt="Desktop, light"> <img src="docs/screenshots/desktop-dark-base.png" width="49%" alt="Desktop, dark">

- Theme-aware (HA CSS variables, light and dark), touch-first (44 px rows, 48 px main buttons), and a
  two-column layout once the card is at least 860 px wide.
- Narrow columns (a sections-view column, about 320–380 px): the six tabs share the width with smaller
  labels instead of scrolling, and the main button shortens (*Start cleaning · 2 rooms* → *Start · 2 rooms*
  below about 440 px, *Start · 2* or *Start* below about 380 px) so it stays a single-line pill next to
  Stop, Dock and Locate.

  <img src="docs/screenshots/narrow-dark-clean.png" width="240" alt="Narrow column, dark"> <img src="docs/screenshots/narrow-light-rooms-selected.png" width="240" alt="Narrow column, rooms preselected, light">
- Efficient updates: each section re-renders only when an entity it reads changes; open dropdowns and
  inputs are never rebuilt under your finger. Toasts and haptic feedback on every action.
- Unavailable sensors, switches and selects are hidden; temporarily unavailable station buttons are shown
  disabled so the layout doesn't jump.

## Limitations

- No map editing (virtual walls, no-go zones, splitting/merging rooms), remote control, schedule editing,
  obstacle photos, or 3D map.
- The integration exposes room **bounding boxes**, not outlines. Overlapping boxes are resolved with the
  map colours (see above); a tap on empty space inside a box still selects that box's room. The room list
  in the *Where to clean?* sheet is always available.
- Home Assistant loads dashboard modules only on a **full page load**. A browser tab or Companion-app view
  that was open while you installed or updated the card shows *Custom element doesn't exist* (or an empty
  red card for non-admins) until it is reloaded. On Android: *Settings → Companion app → Troubleshooting →
  Reset frontend cache*, or force-close the app.
- Non-admin users can use the card; Home Assistant lets them call these services by default.

## Development

```sh
python3 -m venv .venv && .venv/bin/pip install playwright pillow   # uses the installed Google Chrome
.venv/bin/python test/e2e.py               # browser test against a mock hass
.venv/bin/python test/docs_screenshots.py  # regenerate docs/screenshots/
```

- `test/index.html` is a harness with a mock `hass` built from `test/fixture.json`, a **synthetic** fixture
  (entity ids and option lists follow the integration; all values, rooms, coordinates and history are
  made up) and the placeholder map `test/map-placeholder.svg`. Query options: `?theme=dark`,
  `?variant=manual,cleaning,error`, `?tab=care`, `?w=320` (card width in px). `<ha-icon>` draws real
  MDI glyphs from `test/mdi-icons.js`.
- `test/e2e.py` checks every tab renders without console errors (phone and desktop, light and dark) and
  the exact `callService` payloads: map room taps and the where sheet (order, passes, whole home), zone
  drag, spot, go to, the Genius/Manual and cleaning-mode sequences, selects, switches, a consumable reset
  after confirmation, Pause → Resume after a state push, and that the map `<img>` survives updates.
  At card widths 320, 360 and 600 px (light and dark) it checks that the Start pill is at most 52 px
  tall with a one-line label, that all six tabs are visible and unclipped, and that the Clean tab's
  pills don't overflow; that selected rooms on the map are a translucent accent tint (never opaque black,
  light and dark) and the map overlay fills don't rely on `color-mix()`; that *Reload integration* (admins
  only, after confirmation) reloads the config entry by `entry_id` from the device registry and falls back to
  `entity_id` only when no single entry resolves (`?devices=future|legacy|multi|ambiguous|none`); and that every icon the
  card draws is vendored in `test/mdi-icons.js`.
- `deploy.sh` copies the card to a Home Assistant instance over SSH, sets `?v=<VERSION>` on its
  `frontend: extra_module_url` entry, and restarts Core only when that URL changed. Its settings (SSH
  target, optional jump hop and key, config dir, HA URL) live in a git-ignored `deploy.json`; copy
  [`deploy.example.json`](deploy.example.json). `DRY_RUN=1 ./deploy.sh` only reports what it would do.
  Bump `VERSION` in the JS for every release.
- `dashboards/dreame-vacuum.yaml` is an example YAML-mode dashboard with the card in a panel view.

## Credits and third-party notices

No third-party code, images or translations are included in the card. The only third-party material in this repository is the MDI icon path data in `test/mdi-icons.js` (test harness only, see below).

| Project | License | What this card takes from it |
|---|---|---|
| [Tasshack/dreame-vacuum](https://github.com/Tasshack/dreame-vacuum) | MIT | Interoperability only: the card talks to the integration's public interface — entity ids/suffixes and `translation_key`s, state and option values (e.g. `deep_cleaning`, `mop_after_vacuum`), service names and fields (`vacuum_clean_segment`, `vacuum_clean_zone`…), and camera attributes (`calibration_points`, `rooms`, `cleaning_history_picture`). The integration's bundled *Dreame Vacuum Card* is closed-source; nothing from it is used (it was only checked for its element name, to avoid a clash). |
| [PiotrMachowski/lovelace-xiaomi-vacuum-map-card](https://github.com/PiotrMachowski/lovelace-xiaomi-vacuum-map-card) | MIT | Ideas only, from its documentation: mapping map pixels to robot coordinates with calibration points, and the room / zone / point / go-to modes. No code was copied. |
| [Material Design Icons](https://pictogrammers.com/library/mdi/) | Apache-2.0 | The card references icons by name (`mdi:…`) and Home Assistant's own `<ha-icon>` draws them; the card bundles no icon artwork. The test harness vendors the path data of the icons it needs from `@mdi/js` 7.4.47 in `test/mdi-icons.js` so screenshots show real glyphs. |
| [Home Assistant](https://www.home-assistant.io/) | Apache-2.0 | Runs inside the HA frontend and uses its public card API and theme variables. |
| Dreamehome app | — | Inspiration for the tab structure and controls; no assets used. |

"Dreame" is a trademark of its owner; this project is not affiliated with or endorsed by Dreame.

## License

[MIT](LICENSE) © 2026 Kanstantsin Chernik
