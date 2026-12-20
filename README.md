# Apuane

![The sun rising over the Apuan Alps on 17 May, seen from a boat 3 km offshore](docs/cover.jpg)

The Apuan Alps (Tuscany, Italy) seen from a boat sailing parallel to the coast between Bocca di Magra and Viareggio, rendered live in the browser.

The terrain, towns and sea are three.js, built from open elevation data, orthophotos and OpenStreetMap buildings. The sky and the volumetric clouds come from [Cloud Lab](https://github.com/lovisdotio/cloud-lab) by Lovis Odin (MIT), extended so that clouds sit on the ridges, pass in front of and behind the mountains, and are reflected in the sea. The sun follows the real date and time for this place.

**Live: [fabiosantaniellobruun.github.io/apuane](https://fabiosantaniellobruun.github.io/apuane/)** (about 14 MB of data on first load; at night in Rome the default *Now* view is dark, switch to *Free*).

## Run it

```sh
npm install                # three.js
python3 scripts/serve.py   # then open http://127.0.0.1:8765/web/
```

`serve.py` is a static server that turns caching off. Cloud Lab loads its shaders at runtime, and a stale cached `trace.glsl` makes the terrain disappear. It serves the project root (not `web/`), because the page loads `node_modules/three` and `vendor/cloud-lab`.

Every push to `main` publishes the site with `.github/workflows/pages.yml`, which copies `web/`, `vendor/` and the parts of three.js the page imports.

You need a browser with WebGL 2 (the heightmaps are half-float textures, which iPhones can filter too). It has been tested in Chrome only.

## Controls

![The viewer with its controls](docs/controls.jpg)

Drag to look around, scroll to zoom (vertical field of view). The side panel has a language menu (Italian or English; the choice is remembered).

- **Boat**: position along the coast, distance from shore, eye height, lens, rocking and waves, speed (km/h, as a timelapse up to 400), heading, reflections, **Sail**. At either end of the route the boat turns round.
  With rocking at 0 ("still") and the boat not sailing, the view does not change, so Cloud Lab averages successive frames and the clouds lose their grain and streaks. Any movement (rocking, sailing, dragging) restarts the average.
- **Light**: light colours, either automatic from the sun's height or a fixed Cloud Lab preset; haze.
- **Clouds**: type and shape (seed, random on every load if the box is ticked); quality (ray-march step: Fast, Medium, High); position along the coast and distance from it (negative = over the sea), altitude, size, extent of layered clouds; density, erosion, wind, shear, convection, eddies, scattering, light rays.
- **Time bar** (bottom): **Now** uses the current time in Rome. **Free** has a day-of-year slider (or a calendar), the hour, and a time-flow speed. Sunrise and sunset for the day are shown.
- **Copy settings (JSON)** copies every control plus the look direction. The start view is `DEFAULTS` in `web/main.js`, in the same format (without the date, so **Free** opens on today). `window.apuane.apply(json)` applies such a JSON from the console.

For low clouds caught on the ridges, try *Stratocumulus*, distance 14 km, altitude +0.2, size ×0.5, extent 30 km.

## How it works

- **Terrain**: a grid mesh displaced in the vertex shader from a 12.5 m heightmap (50 × 50 km), plus a 150 km background at 60 m (Apennines, Gorgona, Capraia). Normals and soft shadows (a short ray march towards the sun) are computed per pixel.
- **Earth curvature** with standard refraction (k = 1/7): 20 km away the ground drops by 27 m.
- **Towns**: 156,000 OpenStreetMap footprints, extruded and triangulated in the browser to their tagged height or number of floors, otherwise a typical height for the building type.
- **Sun**: NOAA's low-precision solar position with refraction near the horizon, for 44.0° N 10.1° E, in Europe/Rome time with daylight saving (`web/sun.js`, tests in `tests/`, run `npm test`).
- **Light**: sky, haze and tone curve are Cloud Lab's, so land and clouds match. In automatic mode the colours blend between Cloud Lab presets (moonlight, afterglow, dawn or golden hour, high altitude) according to the sun's height.
- **Clouds and land**: three.js and Cloud Lab share one WebGL 2 context. three.js renders land and sea into a linear HDR render target with a depth texture. Cloud Lab stops every ray where it hits the terrain, so clouds can hide the slopes or stand in front of the mountains, then applies its tone curve to the whole frame.
- **Sea**: the sky is reflected analytically, the land through a half-resolution `Reflector` that blurs and fades with distance (buildings at 5%), and the clouds through a second Cloud Lab march along the mirrored ray, with Fresnel and ripples.

### Changes to `vendor/cloud-lab`

- `engine/trace.glsl`: uniforms `landColor`, `landDepth`, `landOn`, `landFar`, `landScale`, `landSea`, `blanketSize`. The ray march stops at the terrain distance; clouds are reflected on the sea; layered clouds (`sea`, `stratocumulus`) have an adjustable extent with a soft round edge instead of a fixed 140 km.
- `engine/index.mjs`: `draw()` accepts `{land, blanket}` and binds the two textures to units 5 and 6.
- `engine/noise.mjs`: exports `cells()` and runs as a module worker started by `index.mjs`, so the browser computes the 3.4 MB noise volume (same bytes, ~0.5 s) instead of downloading `cells.dat`, which is gone.
- Without `land` it behaves as the original (apart from `blanket`, which defaults to 140 km).

## Data

The built data is committed in `web/data/` (about 14 MB), so the viewer runs right after cloning:

| File | MB | Format |
| --- | --- | --- |
| `height-near.bin` | 3.2 | 4000 × 4000 heights at 12.5 m, 1 m steps, stored as differences along x then y (int16), deflated |
| `height-far.bin` | 3.0 | 2500 × 2500 at 60 m, same encoding |
| `buildings.bin` | 3.2 | footprints only: ring sizes, base, height, colour per building, then vertices in 0.1 m (delta-coded, zigzag varints), deflated |
| `ortho.webp` | 1.5 | 4096 px orthophoto, ~12 m per pixel |
| `ortho_coast.webp` | 3.2 | 6144 px orthophoto of the coast, ~4.6 m per pixel |

Sizes are set at the top of `scripts/build.py` (`H_STEP`, `ORTHO_SIDE`). To rebuild, put the sources in `data/` and run it:

```sh
python3 -m venv .venv && .venv/bin/pip install numpy rasterio pillow pyproj
.venv/bin/python -I scripts/build.py
```

| File in `data/` | What | If missing |
| --- | --- | --- |
| `raw/Copernicus_*.tif` | Copernicus GLO-30 DEM, 6 tiles around N43–44 E009–010 (public bucket `copernicus-dem-30m.s3.amazonaws.com`) | required |
| `dtm10_utm.tif` | Regione Toscana DTM, 10 m, EPSG:32632 | Copernicus only (30 m, includes trees and roofs) |
| `ortho_utm.jpg` + `.json` | orthophoto of the whole area, 8192 px | procedural colours from height and slope |
| `ortho_coast_utm.jpg` + `.json` | denser orthophoto of the coastal strip, 2 m | the general orthophoto |
| `buildings.geojson` | OpenStreetMap buildings | no towns |

The fetch scripts are in `scripts/fetch/`; [`data/SOURCES.md`](data/SOURCES.md) records services, layers, steps and licences.

Area: E 565000–615000, N 4845000–4895000 (UTM 32N). The scene frame is in metres: x = east, y = up, z = south, origin at E 590000 N 4870000.

## Licences and credits

- Code in this repository: MIT (see `LICENSE`). Cloud Lab in `vendor/cloud-lab`: MIT, © Lovis Odin, with the changes listed above.
- Terrain: Copernicus GLO-30, © DLR e.V. 2010–2014 and © Airbus Defence and Space GmbH 2014–2018, provided under COPERNICUS by the European Union and ESA; all rights reserved.
- DTM 10 m © Regione Toscana – SIPT, CC BY 4.0. This licence is inferred from the region's open data policy; there is no dataset-specific record.
- Orthophoto 2024/2025 © Regione Toscana, CC BY 4.0.
- Buildings © OpenStreetMap contributors, ODbL. `web/data/buildings.bin` is a derived database and is available under the [ODbL](https://opendatacommons.org/licenses/odbl/).

The viewer shows these credits in the top right corner.
