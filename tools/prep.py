"""Prepare DEM grid + building table for the 3D viewer.
Ground under each building = median DEM value inside the footprint (bare-earth DTM).
"""
import sys, json, base64, numpy as np, rasterio, geopandas as gpd
from rasterio.mask import mask
from rasterio.enums import Resampling
from shapely.validation import make_valid
from shapely.geometry import Polygon, MultiPolygon

root = sys.argv[1]
dem_p = root + '/data_raw/dem/dem_UnI.tif'
bld_p = root + '/data_raw/bld/University_Buildings_new.shp'
out_p = root + '/viewer/data.js'
RES = 1.0

with rasterio.open(dem_p) as r:
    full = r.read(1); valid = full > -1e30
    rows = np.where(valid.any(1))[0]; cols = np.where(valid.any(0))[0]
    r0, r1, c0, c1 = rows[0], rows[-1] + 1, cols[0], cols[-1] + 1
    win = rasterio.windows.Window(c0, r0, c1 - c0, r1 - r0)
    tr = r.window_transform(win)
    fac = RES / r.res[0]
    W = int((c1 - c0) / fac); H = int((r1 - r0) / fac)
    sub = r.read(1, window=win, out_shape=(H, W), resampling=Resampling.average)
    vm = r.read(1, window=win, out_shape=(H, W), resampling=Resampling.nearest) > -1e30
    sub = np.where(vm & (sub > -1e30) & (sub < 1000), sub, np.nan)
    x0 = tr.c; y0 = tr.f  # top-left
    g = gpd.read_file(bld_p).to_crs(r.crs)
    blds = []
    for i, row in g.iterrows():
        geom = make_valid(row.geometry)
        if geom.geom_type == 'GeometryCollection':
            geom = MultiPolygon([p for p in geom.geoms if p.geom_type == 'Polygon'])
        polys = [geom] if geom.geom_type == 'Polygon' else list(geom.geoms)
        polys = [p for p in polys if p.area > 1]
        if not polys:
            print('skip sliver', i, row.Building_N, geom.area); continue
        a, _ = mask(r, [geom], crop=True, nodata=np.nan, filled=True, all_touched=True)
        a = a[0]; a = a[(a > -1e30) & np.isfinite(a)]
        nf = row.num_floors
        floors = [int(s) for s in str(nf).split(',')] if nf not in (None, '') and str(nf) != 'None' else []
        def s(v):
            return None if v is None or (isinstance(v, float) and np.isnan(v)) else (str(v).strip() if isinstance(v, str) else v)
        blds.append(dict(
            id=i,
            code=None if np.isnan(row.Building_C) else int(row.Building_C),
            zone=None if np.isnan(row.Zone) else int(row.Zone),
            name=s(row.Building_N), dept=s(row.Department), note=s(row.Other_Buil),
            floorsRaw=s(nf), floors=floors,
            fp=None if np.isnan(row.Foot_print) else float(row.Foot_print),
            area=round(geom.area, 1),
            g=dict(med=round(float(np.median(a)), 2), min=round(float(a.min()), 2), max=round(float(a.max()), 2)),
            rings=[[[round(x - x0, 2), round(y0 - y, 2)] for x, y in list(p.exterior.coords)[:-1]] for p in polys],
            holes=[[[[round(x - x0, 2), round(y0 - y, 2)] for x, y in list(h.coords)[:-1]] for h in p.interiors] for p in polys],
        ))

q = np.where(np.isfinite(sub), np.round((sub + 5) * 100), 65535).astype('<u2')
meta = dict(W=W, H=H, res=(c1 - c0) * r.res[0] / W, originE=x0, originN=y0, crs='EPSG:32644',
            zmin=float(np.nanmin(sub)), zmax=float(np.nanmax(sub)))
with open(out_p, 'w', encoding='utf-8') as f:
    f.write('window.DEM_META=' + json.dumps(meta) + ';\n')
    f.write('window.DEM_B64="' + base64.b64encode(q.tobytes()).decode() + '";\n')
    f.write('window.BUILDINGS=' + json.dumps(blds, ensure_ascii=False) + ';\n')
print(meta, len(blds))
for b in sorted(blds, key=lambda b: b['g']['med'])[:3] + sorted(blds, key=lambda b: b['g']['med'])[-3:]:
    print(b['name'], b['floors'], b['g'])

# ---------- roads (OpenStreetMap extract, data_raw/roads/osm_roads.json) ----------
import os
from shapely.geometry import LineString
rp = root + '/data_raw/roads/osm_roads.json'
roads = []
if os.path.exists(rp):
    d = json.load(open(rp, encoding='utf-8'))
    rg = gpd.GeoDataFrame(
        [dict(name=e['tags'].get('name'), cls=e['tags']['highway'],
              geometry=LineString([(p['lon'], p['lat']) for p in e['geometry']])) for e in d['elements'] if len(e.get('geometry', [])) > 1],
        crs=4326).to_crs(32644)
    def zok(x, y):
        c = int((x - x0) / RES); r_ = int((y0 - y) / RES)
        return 0 <= c < W and 0 <= r_ < H and np.isfinite(sub[r_, c])
    for row in rg.itertuples():
        line = row.geometry
        n = max(2, int(line.length / 2.0) + 1)
        pts = [line.interpolate(k / (n - 1), normalized=True) for k in range(n)]
        run = []
        for p in pts:
            if zok(p.x, p.y):
                run.append([round(p.x - x0, 1), round(y0 - p.y, 1)])
            else:
                if len(run) > 1: roads.append(dict(name=row.name, cls=row.cls, pts=run))
                run = []
        if len(run) > 1: roads.append(dict(name=row.name, cls=row.cls, pts=run))
with open(out_p, 'a', encoding='utf-8') as f:
    f.write('window.ROADS=' + json.dumps(roads, ensure_ascii=False) + ';\n')
print('roads', len(roads))
