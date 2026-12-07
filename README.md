# University of Moratuwa: Building Heights Above Sea Level

An interactive 3D model of the University of Moratuwa campus. It shows how high the top of each building reaches above **MSL (mean sea level)**, the average level of the sea, taken as 0 m.

A building's top height is the ground level where it stands plus the building's own height. Because the campus ground rises by more than 20 m, a short building on high ground can reach higher than a tall building on low ground. The model makes that visible.

## Open it

Open `viewer/index.html` in Chrome, Edge or Firefox. It is a single file and works offline.

## What it does

- Colours every building by top height, own height or ground level.
- Moves a height limit plane. Any part of a building above it is shown with red stripes, with a count of the buildings above it.
- Lets you change the floor height and the roof allowance, and every building updates.
- Click a building to see its ground level, height, top height, comparison with the limit and how many floors fit under it. You can also try adding or removing floors.
- Has a sortable and searchable building table, which can be downloaded as CSV.
- Shows roads, contour lines (every 1 m), height labels, a north arrow, a scale bar and the ground level under the pointer.

Mouse controls: left-drag moves the map, right-drag (or Shift + drag) rotates and tilts, the wheel zooms to the pointer, and double-click goes to a building.

## How heights are calculated

- **Ground level**: the middle (median) value of the 0.5 m elevation model inside the building outline.
- **Building height**: number of floors x height of one floor (default 3.5 m) + roof allowance (default 1.0 m). Where a building has parts with different numbers of floors, the tallest part is used. If the number of floors is not recorded, 1 floor is assumed.
- **Top height** = ground level + building height.

Heights are taken as given in the elevation model. Its vertical reference is assumed to be MSL.

## Data

- Elevation model: `dem_UnI.tif` (0.5 m, EPSG:32644). Not included in this repository.
- Building outlines: `University_Buildings_new.shp`. Not included in this repository.
- Roads: © OpenStreetMap contributors (ODbL), in `data_raw/roads/osm_roads.json`.

## Rebuild

Put the elevation model in `data_raw/dem/` and the building shapefile in `data_raw/bld/`. Then run:

```
python -I tools/prep.py "<path to this folder>"
cd tools/build
npm install
node build.mjs
```

The first command needs Python with rasterio, geopandas and shapely. The build uses three.js, esbuild and the Inter font.
