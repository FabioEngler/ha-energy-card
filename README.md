# Energy Flow Card

An animated, responsive Home Assistant Lovelace card for **live power**. See solar, grid, battery, and calculated home consumption alongside a list of individual consumers. Follows your Home Assistant theme and, by default, your device's reduced motion preference.

## Features

- Glowing directional particles with short trails, smooth speed changes, and power-driven density and brightness. Streams fade into the junction, and slow down and fade before stopping or reversing.
- Automatic home consumption: **solar + grid import + battery discharge − grid export − battery charge**.
- Separate import/export and charge/discharge sensors, or signed sensors with configurable direction.
- Line thickness follows power, and the line and particles into the home carry the colors of their sources.
- Battery ring showing the state of charge, with a light running along it while charging.
- Several solar plants, such as a roof system and balcony plants: one ring segment and one tile per plant, with energy today and utilization.
- A small green arrow next to the battery power while charging, and a red one while discharging.
- A device with its own electricity meter, such as a heat pump on a separate tariff: supplied directly by the grid and never counted as home consumption.
- Idle sources step back, and solar shows a moon after sunset.
- The two largest running consumers right in the diagram, connected to the home.
- One, two, or three columns depending on the card's width, with the sections spread evenly so that little space stays empty.
- Larger home total with a segmented ring showing the estimated solar/grid/battery mix.
- iPhone/Safari-compatible native SVG diagram icons and readable text sizes that stay consistent on narrow cards and after rotation.
- Energy today in kWh with self-sufficiency and self-consumption, read from Home Assistant's own statistics.
- Estimated time until the battery is full or down to its reserve.
- Battery state of charge with a charge-level icon and ring, glowing green when charging and red when discharging.
- Consumer list with power, percentage, optional automatic sorting, and untracked “Other consumption”. Designed for 5–10 consumers; no hard limit.
- Estimated household solar/grid/battery source mix. Sources are allocated proportionally across the home, export, and charging loads. This is an estimate, not measured physical routing or battery provenance.
- Visual editor for sensor selection, labels, icons, ordering, animation, and sorting.
- Consumer entity icons, clearer power values, small shares displayed as `<1%`, and offline badges. Offline consumers still count as 0 W.
- Tap a consumer or source to open Home Assistant's entity details. Source nodes also support Enter and Space for keyboard access.
- English and German, following the language and number format of your Home Assistant profile.
- Starts with the power sensors of your energy dashboard; **Detect sensors** in the editor fills empty fields later.
- Compact layout, and separately hideable title, source mix, and consumer sections.
- mW, W, kW, and MW sensors supported for live power. Energy sensors in kWh are used only for the energy today section.

## Install with HACS

Install the latest versioned release for normal HACS update notifications. Each release includes the built `ha-energy-card.js` asset. The repository also includes `dist/ha-energy-card.js` for development installs from `main`.

1. Open **HACS** in Home Assistant.
2. Open the three-dot menu → **Custom repositories**.
3. Add `https://github.com/FabioEngler/ha-energy-card` and choose **Dashboard** (called **Lovelace** or **Plugin** in some HACS versions).
4. Find **Energy Flow Card**, download the latest release, and reload your browser.
5. Check **Settings → Dashboards → Resources**. HACS normally registers `/hacsfiles/ha-energy-card/ha-energy-card.js` as a **JavaScript module**. If it does not, add that resource manually. You may need Advanced Mode enabled in your Home Assistant profile to see Resources.
6. Edit a dashboard → **Add card** → search for **Energy Flow Card**. The card starts with the power sensors it finds; check them in the visual editor.

If the card is not listed, refresh the browser cache and confirm the resource URL loads. You can also add a Manual card with `type: custom:energy-flow-card` and switch to the visual editor.

### Updating and animation settings

HACS offers updates when a newer release is available. If you previously installed `main`, open Energy Flow Card in HACS, choose **Redownload**, and select the latest version (starting with **v0.2.0**) to switch to versioned releases. Refresh the Home Assistant browser or companion app afterward. If an older version remains visible, clear the frontend cache and reload. Development changes can still be installed by selecting `main` instead of a release.

In the visual editor, **Flow animation** offers **Follow device preference**, **Always animate**, and **Off**. The default follows your device's reduced motion preference. Choose **Always animate** to enable moving dots even on devices with reduced motion enabled. Particles move continuously without waiting for sensor updates; their direction follows import/export and charge/discharge. Speed eases toward new readings over roughly 1–2 seconds. Zero or unavailable flows slow down and fade out. With motion disabled, static arrows indicate direction instead. Consumer bars ease to new proportions over 400 ms while numeric readings update immediately.

In YAML, `animation: true` always animates, `animation: false` disables motion, and omitting `animation` follows the device preference.

**Full animation at (W)** sets the power ceiling for visual intensity, defaulting to **10,000 W per connection**. A logarithmic scale makes low and medium loads distinguishable, then caps at **six particles per connection**, **48 SVG units/second**, **95% particle opacity**, and **18 units line thickness**, with a fixed glow size. Line thickness follows the square root of power, so it stays readable without motion. Above the ceiling, the visuals remain at those limits while actual power readings continue to display normally. Lower the setting for a smaller installation or raise it for larger loads. YAML uses `animation_power_max: 10000`.

Each card uses one animation loop and pauses it when the diagram is off screen, the browser tab is hidden, motion is disabled, or all streams have stopped. Particle positions survive sensor updates and power-ceiling changes. Consumer rows retain their bars when sorting changes.

### Publishing releases (repository owner)

Update the package version, run tests, rebuild, and commit the source and bundle together. Then push a matching tag. For example, to publish v0.2.0:

```sh
git tag v0.2.0
git push origin v0.2.0
```

The **Build and release** GitHub Actions workflow checks the version against the tag, runs tests, rebuilds the card, and checks the committed bundle before attaching `ha-energy-card.js` to a published GitHub release. Confirm that the release and asset exist before selecting that release in HACS. Release creation requires GitHub Actions to be enabled with the workflow's contents-write permission.

## Interactions and status

Tap a consumer to open its entity's native Home Assistant more-info dialog, including when it is offline. Consumer icons follow the entity's Home Assistant icon unless overridden in the visual editor.

Solar opens its production entity; with several plants, the total sensor if one is selected, otherwise the plant producing most. Tap a plant's tile to open that plant. Grid and battery open the combined sensor, or the sensor for the current direction when separate sensors are configured: import/export for grid and discharge/charge for battery. At idle, the first configured power sensor is used. Home and Other consumption are calculated values and do not open an entity dialog.

Sources at 1 W or less appear dimmed; the battery's state of charge stays fully readable. Solar shows a moon while it is idle and Home Assistant's `sun.sun` is below the horizon, so an outage during the day still looks different. Unavailable sources are never dimmed.

The line into the home is split into the estimated solar, grid, and battery shares, and each particle has the color of one source.

The two largest running consumers appear above and below the home, with their own icon and color; tap one to open its details. A device keeps its place until another one uses clearly more power, so similar loads do not swap constantly. They also stay visible when the consumer list is hidden.

Battery icons follow state of charge when configured. Charging above 1 W glows green; discharging above 1 W glows red. A small arrow in front of the power shows the same: green and down while charging, red and up while discharging. Idle or unavailable batteries have no glow. Offline consumer badges indicate that no usable reading is available; the row and totals continue to use 0 W until readings recover.

The header shows **Live** only while every configured source delivers a usable reading. **Incomplete** means at least one source sensor is unavailable, **Updating** marks the short balance grace period described below, and **Disconnected** means the browser lost its connection to Home Assistant.

## Layout and language

**Layout** switches between **Normal** and **Compact**, which removes spare space and explanatory text. **Show title**, **Show home power sources**, **Show solar plants**, **Show energy today**, **Show separate meter**, **Show consumers**, and **Show top consumers in the diagram** hide parts of the card in either layout. Warnings and any status other than **Live** stay visible even with hidden sections.

```yaml
layout: compact
show_header: false
show_sources: true
show_solar: true
show_energy: true
show_separate_meter: true
show_consumers: true
show_top_consumers: true
```

Texts and numbers follow your Home Assistant user profile. German and English are included; other languages use English texts with their own number format.

The card uses two columns from a width of about 700 px and three from about 1000 px, in both layouts. In a sections dashboard, a card across 36 grid columns (a section three columns wide) gets three. No setting is needed: solar plants, energy today, the separate meter, and consumers are spread over the columns in this order so that all end up similarly tall. With two columns, the first of them can move below the diagram. The diagram grows with its column. A card with fewer sections uses fewer columns.

## Automatic sensor detection

New cards, and **Detect sensors** in the visual editor, look for power sensors in this order:

1. Power sensors, battery state of charge and capacity, energy meters, and up to ten individual devices of your **energy dashboard**. Devices behind another device with a power sensor are skipped to avoid counting them twice.
2. Sensors with a unique, clear name, such as `sensor.solar_power` or “Netzbezug”.

Only empty fields are filled. Several solar plants are added as a list if each has a power sensor in the energy dashboard; the list then replaces a single solar sensor. If several grid or battery power sensors exist, or only some solar plants have one, the field stays empty: combine them with a Home Assistant sum helper and select that sensor. Check the direction of signed sensors that were found by name.

## Several solar plants

Add every plant under **Solar plants** in the visual editor, or let **Detect sensors** take them from your energy dashboard.

```yaml
solar_sources:
  - entity: sensor.roof_power
    name: Roof
    energy: sensor.roof_energy   # optional, kWh today
    peak: 8.2                    # optional, kWp
  - entity: sensor.balcony_south_power
    name: Balcony south
    color: "#e06c1f"             # optional
```

The card adds the plants up. **Do not add a sensor that already contains their total**, or its power counts twice. If `solar_entity` is set as well, the card does not use it for any calculation; tapping Solar opens it, which is handy for the history of a total sensor.

The ring around Solar shows each plant's share of the current power. With its peak power, a plant also shows how much of it is being delivered. If all plants have an energy meter and **Energy today** has no solar meter, their sum is used there.

Many small inverters switch off in the dark. While `sun.sun` is below the horizon or lower than 10°, a listed plant without a reading counts as 0 W. Higher sun means an outage: the plant shows **Unavailable** and the card is marked **Incomplete**, because the total would be too low. Without the `sun.sun` entity, a missing reading always counts as an outage.

## Separate electricity meter

Use **Separate meter** in the visual editor for a device with its own grid connection and meter, which your grid sensor does **not** see. A typical example is a heat pump on its own tariff.

```yaml
separate_meter:
  entity: sensor.heat_pump_power
  name: Heat pump
  icon: mdi:heat-pump-outline     # optional
  color: "#A99AF7"                # optional
  energy: sensor.heat_pump_energy # optional, kWh today
```

The device appears below the grid with its own line, and in its own section with today's energy. It is not part of home consumption, the source mix, self-sufficiency, or self-consumption. While only this device draws power, the grid shows **House meter** with 0 W: the grid circle always shows your main meter.

To avoid counting the device twice, the card ignores it in the consumer list, and ignores its energy meter among the grid import meters, where the energy dashboard often lists it.

If your grid sensor already includes the device, as with a cascaded meter, add it as a normal consumer instead.

## Energy today

Choose the energy meters under **Energy today (kWh)**, or let **Detect sensors** take them from your energy dashboard. The section appears as soon as one meter is configured.

```yaml
energy:
  solar: sensor.solar_energy
  grid_import:              # several meters are added up
    - sensor.grid_import_day_tariff
    - sensor.grid_import_night_tariff
  grid_export: sensor.grid_export_energy
  battery_charge: sensor.battery_charge_energy
  battery_discharge: sensor.battery_discharge_energy
```

The card asks Home Assistant's recorder for each meter's change since midnight, so meters that count up forever and meters that reset daily both work. A meter needs recorded statistics, like every sensor in the energy dashboard. A meter without a reading since midnight, such as an inverter that is off at night, counts as 0 kWh. Values refresh every five minutes, when Home Assistant has compiled new statistics.

- **Consumed:** solar + grid import + battery discharge − grid export − battery charge. It is shown only when every source of your live power has its meter; otherwise the card names what is missing.
- **Self-sufficiency:** the share of consumption not imported from the grid.
- **Self-consumption:** the share of solar production not exported.

Both ratios assume that exported energy is solar and imported energy goes to the home. If you charge the battery from the grid or export from the battery, they are approximations.

## Battery time

With **Usable battery capacity (kWh)** and a state of charge sensor, the card shows “Full in …”, or “Empty in …” (“At reserve in …” with a reserve) below the battery. **Battery reserve (%)** is the level your battery is never discharged below; the estimate ends there. It uses battery power averaged over roughly two minutes, is rounded to five minutes, and assumes the current power stays the same. Below 20 W or beyond 48 hours the normal status is shown.

```yaml
battery_capacity: 7.7
battery_reserve: 10
```

## Sensor setup

Configure only sources you have; absent sources count as zero and are hidden from the diagram and source mix. A configured but unavailable, nonnumeric, or unsupported-unit source sensor makes dependent totals unavailable. Consumer readings that are unavailable, unknown, missing, or invalid are treated as 0 W.

- **Solar:** positive generation power.
- **Grid, separate:** positive import and export values.
- **Grid, combined:** positive means import, negative means export. Enable **Invert direction** if your sensor uses the opposite convention.
- **Battery, separate:** positive discharge and charge values. Discharge supplies the home; charge draws power from it.
- **Battery, combined:** positive means discharge, negative means charge. Inversion is supported.
- **Battery state of charge:** optional numeric percentage, 0–100.
- **Consumers:** positive consumption power. Choose non-overlapping sensors; do not include both a room total and all its devices unless you intend to double count.

Use solar and battery readings on the same electrical measurement boundary, ideally AC-side power. Hybrid inverter totals that already include battery discharge should not be combined with that discharge a second time. Inverter losses and unsynchronized updates can create temporary measurement mismatches.

The home total does not require a dedicated sensor. Other consumption is calculated home power minus the configured consumers. Negative balances are clamped to zero and flagged. Unavailable consumers display 0 W and contribute zero to the calculation, so Other consumption stays available while the home total is known. Normal readings resume automatically when a consumer comes back online. Source percentages for individual consumers are deliberately omitted.

Solar, grid, and battery sensors can update at different times. When their readings temporarily do not balance, the card allows a **three-second grace period**: the last balanced home total and source mix stay visible with an **Updating** label. Source and consumer readings continue updating, and Other consumption uses the held home total with the current consumer readings. A recovered balance displays immediately. If readings remain inconsistent, the hold ends and the measurement warning appears, even if no new sensor update arrives. At startup, there is no held value until a balanced reading is available. Unavailable source sensors still show an immediate warning.


## YAML example

All these settings are also available in the visual editor. Replace the example entity IDs with your own:

```yaml
type: custom:energy-flow-card
title: Live energy
solar_entity: sensor.solar_power
grid:
  import_entity: sensor.grid_import_power
  export_entity: sensor.grid_export_power
battery:
  import_entity: sensor.battery_discharge_power
  export_entity: sensor.battery_charge_power
battery_soc_entity: sensor.battery_soc
animation: true
animation_power_max: 10000
sort_by_power: false
consumers:
  - entity: sensor.heat_pump_power
    name: Heat pump
    icon: mdi:heat-pump-outline
  - entity: sensor.ev_charger_power
    name: EV charger
    icon: mdi:car-electric-outline
```

For a signed grid sensor, replace the grid section with:

```yaml
grid:
  entity: sensor.grid_power
  invert: false
```

The same `entity` and `invert` options apply to `battery`. Use either combined or separate mode for each source. If both are present in YAML, the combined entity takes precedence.

## Manual installation

Run the build below, copy `dist/ha-energy-card.js` into Home Assistant's `/config/www/ha-energy-card.js`, and register `/local/ha-energy-card.js` as a JavaScript module in dashboard Resources. Do not register both manual and HACS copies simultaneously: only the first one loaded is used, and the browser console shows a warning.

## Development

Use Node.js 22 or newer and npm:

```sh
npm ci
npm test
npm run build
```

Browser regression tests run against the built bundle with lightweight Home Assistant element stand-ins. To install Chromium and run them:

```sh
npx playwright install --with-deps chromium webkit
npm run test:browser
```

The suite runs desktop Chromium and an iPhone profile in WebKit (Safari's browser engine). If only system Chromium is available locally, use `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium npm run test:browser -- --project=chromium`; CI and releases still run both projects. The tests cover continuous motion, reversals, stopping, the visual caps, consumer bar transitions, source colors, the charge ring, top consumers, the wide layout, reduced motion, off-screen pausing, balance-grace recovery, mobile icon positioning, minimum text sizes, and rotation. CI and release workflows run them before publishing.

`npm run dev` rebuilds the bundle on changes; copy the rebuilt bundle to your test Home Assistant instance and refresh the dashboard. No backend service, credentials, or separate runtime is required for the card. Home Assistant supplies entity updates through its `hass` property.

The build produces one self-contained ES module at `dist/ha-energy-card.js`. Commit the rebuilt bundle whenever the card changes; CI checks that the committed bundle matches the source. Tests cover power balance, units, signed sensors, missing readings, source allocation, and consumer sorting. A real Home Assistant installation is still needed to validate integration and entity selection against your sensors.

Diagram icon paths are bundled from Material Design Icons by Pictogrammers. See [third-party notices](licenses/README.md).

## Colors

Open **Colors** in the visual editor to choose Solar, Grid, Battery, Home, Consumers, Charging, and Discharging colors. Enter `#RGB` or `#RRGGBB`, or use the color picker. Clearing a hex field restores the default. Colors apply consistently to circles, flow lines and particles, source mix, and battery glow. The line into the home uses the source colors. Each consumer also has an optional color override for its bar. Incomplete hex codes are not saved.

```yaml
colors:
  solar: "#FFB300"
  grid: "#9575CD"
  battery: "#26A69A"
  home: "#42A5F5"
  consumers: "#29B6F6"
  charging: "#43A047"
  discharging: "#E53935"
consumers:
  - entity: sensor.heat_pump_power
    color: "#FF7043"
```

Quote hex values in YAML so `#` is not interpreted as a comment. Larger circles preserve space around readable labels, including on narrow iPhone cards.

## Battery charge-level colors

The battery **icon** and the **ring** around it are red below 20%, amber from 20% to below 80%, and green from 80%. Empty (0%) always shows red. Missing or invalid charge readings keep the icon neutral and the ring empty. Without a state of charge sensor there is no ring. The surrounding charging/discharging glow remains independent.

Change **Low battery below (%)** and **High battery from (%)** in the visual editor. Low must be smaller than high; the editor flags an invalid combination and keeps the last valid values. Under **Colors**, **Battery low**, **Battery medium**, and **Battery high** accept custom hex codes. Example:

```yaml
battery_soc_low: 25
battery_soc_high: 85
colors:
  battery_low: "#E53935"
  battery_medium: "#FFB300"
  battery_high: "#43A047"
```

## License

Released under the [MIT License](LICENSE). Bundled Material Design Icons keep their own license; see [third-party notices](licenses/README.md).
