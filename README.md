<div align="center">

# Building Heights Above Sea Level

**An interactive 3D model of the University of Moratuwa campus, showing how high every building reaches above mean sea level.**

[![Open the live model](https://img.shields.io/badge/Open_the_live_model-1f5f8f?style=for-the-badge&logo=googlechrome&logoColor=white)](https://miralamendra.github.io/UOM---Roof-levels-above-MSL/)

[![GitHub Pages](https://img.shields.io/badge/GitHub%20Pages-live-2ea44f?logo=github)](https://miralamendra.github.io/UOM---Roof-levels-above-MSL/)
[![three.js](https://img.shields.io/badge/three.js-r170-000000?logo=threedotjs&logoColor=white)](https://threejs.org/)
[![Python](https://img.shields.io/badge/Python-3.13-3776AB?logo=python&logoColor=white)](https://www.python.org/)
[![Works offline](https://img.shields.io/badge/works-offline-6b6860)](#open-it)
[![Roads](https://img.shields.io/badge/roads-OpenStreetMap-7EBC6F?logo=openstreetmap&logoColor=white)](https://www.openstreetmap.org/copyright)

<br>

<a href="https://miralamendra.github.io/UOM---Roof-levels-above-MSL/"><img src="docs/screenshot.jpg" alt="3D model of the University of Moratuwa campus with buildings coloured by top height and a 30 m height limit" width="100%"></a>

</div>

---

## Why this exists

Height limits apply to how high a building reaches **above sea level**, not to how many floors it has.

The University of Moratuwa campus sits on ground that rises by more than 20 m, so storey counts alone are misleading:

| Building | Floors | Ground level | Top height |
| :-- | :-: | --: | --: |
| Pavement Research Building | 3 | 2.4 m | **13.9 m** |
| Administration Building | 2 | 22.9 m | **30.9 m** |

The 2-storey building reaches **17 m higher** than the 3-storey one. This model shows that for every building on campus, so the master plan committee can see where taller buildings are possible.

> **MSL (mean sea level)** is the average level of the sea, taken as 0 m. Every height in this project is measured from it.

## Features

| | |
| :-- | :-- |
| **Height limit** | Move a flat limit plane up and down. Any part of a building above it turns red, and the count of buildings above it updates. |
| **Three colour views** | Colour buildings by top height, by their own height, or by the ground level they stand on. |
| **Building details** | Click any building to see its ground level, height, top height, how far it is above or below the limit, and how many floors would fit. |
| **Try more floors** | Add or remove floors on any building and see its new top height straight away. |
| **Adjustable rule** | Change the height of one floor and the roof allowance; every building updates. |
| **Building list** | Sort and search all 76 buildings, and download the table as a CSV file. |
| **Map tools** | Compass, 2D and 3D views, zoom buttons, scale bar, roads, 5 m contour lines and the ground level under the pointer. |

## Open it

**Online:** [miralamendra.github.io/UOM---Roof-levels-above-MSL](https://miralamendra.github.io/UOM---Roof-levels-above-MSL/)

**Offline:** download [`viewer/index.html`](viewer/index.html) and double-click it. It is a single file with everything built in and needs no internet connection.

### Moving around

| Action | Mouse | Touch screen |
| :-- | :-- | :-- |
| Move the map | Left-click and drag | One finger |
| Rotate and tilt | Right-click and drag, or Shift + drag | Two fingers |
| Zoom | Mouse wheel (zooms to the pointer) | Pinch |
| Open a building | Click it, double-click to fly to it | Tap it |

## How heights are calculated

```
Building height = number of floors × height of one floor + roof allowance
Top height      = ground level + building height
```

| Value | How it is found | Default |
| :-- | :-- | :-- |
| Ground level | Middle (median) value of the elevation model inside the building outline | from data |
| Height of one floor | Set in the model | 3.5 m |
| Roof allowance | Set in the model, for roof slab and parapet | 1.0 m |

Notes:

- Where a building has parts with different numbers of floors (for example "1, 2, 3"), the tallest part is used.
- One building has no recorded number of floors, so 1 floor is assumed and marked in the list.
- Heights are taken as given in the elevation model. Its vertical reference is assumed to be MSL.
- Top heights are calculated, not measured. Check important buildings against surveyed roof levels.

## Data

| Layer | Source | Notes |
| :-- | :-- | :-- |
| Ground levels | University of Moratuwa digital elevation model | 0.5 m grid, bare ground, WGS 84 / UTM 44N (EPSG:32644). Not included in this repository. |
| Buildings | `University_Buildings_new` shapefile | 76 outlines with name, department, zone and number of floors. Not included in this repository. |
| Roads | © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) | Open Database License (ODbL). Included in `data_raw/roads/`. |

## Project structure

```
├── index.html              Redirects the website address to the model
├── viewer/
│   ├── index.html          The finished model (single file, works offline)
│   └── data.js             Processed ground levels, buildings and roads
├── tools/
│   ├── prep.py             Reads the elevation model and buildings, writes viewer/data.js
│   └── build/              Builds viewer/index.html (three.js, esbuild, Inter font)
├── data_raw/roads/         OpenStreetMap roads for the campus area
└── docs/screenshot.jpg
```

## Rebuild from the data

Requirements: Python 3 with `rasterio`, `geopandas` and `shapely`, and Node.js.

1. Put `dem_UnI.tif` in `data_raw/dem/` and `University_Buildings_new.shp` (with its side files) in `data_raw/bld/`.
2. Process the data:
   ```
   python -I tools/prep.py "<path to this folder>"
   ```
3. Build the model:
   ```
   cd tools/build
   npm install
   node build.mjs
   ```

The result is written to `viewer/index.html`.

## Built with

[three.js](https://threejs.org/) for 3D rendering, [esbuild](https://esbuild.github.io/) for bundling, the [Inter](https://rsms.me/inter/) typeface, and [rasterio](https://rasterio.readthedocs.io/) and [GeoPandas](https://geopandas.org/) for data processing

---

<div align="center">
<sub>Made by <a href="https://github.com/miralamendra">Miral Amendra</a> for the University of Moratuwa master plan.</sub>
</div>
