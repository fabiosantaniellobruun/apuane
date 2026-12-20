"""Turn data/ (DEM, ortho, OSM buildings) into compact files for web/data/.

Run: .venv/bin/python -I scripts/build.py
World frame shared with web/main.js: x = E - E0, y = up, z = N0 - N (metres, EPSG:32632).
"""
import glob
import json
import shutil
import zlib
from pathlib import Path

import numpy as np
import rasterio
from rasterio.transform import from_bounds
from rasterio.warp import Resampling, reproject

ROOT = Path(__file__).resolve().parent.parent
DATA, OUT = ROOT / 'data', ROOT / 'web' / 'data'
E0, N0 = 590000, 4870000
NEAR, NEAR_N = (565000, 4845000, 615000, 4895000), 4000   # 12.5 m
FAR, FAR_N = (515000, 4795000, 665000, 4945000), 2500     # 60 m
SEA = -15.0
H_STEP = 1.0                      # metres per height unit
ORTHO_SIDE = {'ortho': 4096, 'ortho_coast': 6144}   # longest side in px: ~12 m and ~4.6 m per pixel


def warp(paths, bounds, n, nan_fill=None):
    dst = np.full((n, n), np.nan, np.float32)
    transform = from_bounds(*bounds, n, n)
    for p in paths:
        with rasterio.open(p) as src:
            part = np.full((n, n), np.nan, np.float32)
            reproject(rasterio.band(src, 1), part, dst_transform=transform, dst_crs='EPSG:32632',
                      dst_nodata=np.nan, src_nodata=src.nodata, resampling=Resampling.bilinear)
            dst = np.where(np.isnan(dst), part, dst)
    if nan_fill is not None:
        dst = np.where(np.isnan(dst), nan_fill, dst)
    return dst, transform


def heights(bounds, n, name):
    cop, _ = warp(sorted(glob.glob(str(DATA / 'raw' / 'Copernicus_*.tif'))), bounds, n, 0.0)
    h = np.where(cop <= 0.05, SEA, cop)   # Copernicus marks sea as exactly 0
    dtm = DATA / 'dtm10_utm.tif'
    if name == 'near' and dtm.exists():
        fine, _ = warp([dtm], bounds, n)
        # reclaimed land around Massaciuccoli sits below sea level: keep it dry
        h = np.where(np.isnan(fine), h, np.maximum(fine, 0.3))
        print(f'  DTM regionale su {np.mean(~np.isnan(fine)):.0%} della griglia, resto Copernicus')
    (OUT / f'height-{name}.bin').write_bytes(zlib.compress(delta2(np.round(h / H_STEP)).tobytes(), 9))
    print(f'  {name}: {n}x{n}, {h.min():.1f}..{h.max():.1f} m')
    return h


def delta2(q):
    """Int grid -> int16 differences along x then y: smooth terrain becomes mostly 0 and ±1, which deflate packs well."""
    d = np.diff(np.diff(q.astype(np.int32), axis=1, prepend=0), axis=0, prepend=0)
    assert np.abs(d).max() < 32768
    return d.astype('<i2')


def ortho(name):
    src = DATA / f'{name}_utm.jpg'
    if not src.exists():
        return None
    meta = json.loads((DATA / f'{name}_utm.json').read_text())
    from PIL import Image
    Image.MAX_IMAGE_PIXELS = None
    img = Image.open(src)
    scale = min(1.0, ORTHO_SIDE[name] / max(img.size))
    if scale < 1:
        img = img.resize((round(img.width * scale), round(img.height * scale)), Image.LANCZOS)
    img.convert('RGB').save(OUT / f'{name}.webp', quality=75, method=6)
    print(f'  {name}: {img.size}')
    return meta['bounds']


def ortho_mask():
    """Where the Tuscan ortho has data: the regional DTM's coverage (the ortho is white elsewhere, like the quarries)."""
    from PIL import Image
    valid, _ = warp([DATA / 'dtm10_utm.tif'], NEAR, 2048)
    Image.fromarray((~np.isnan(valid)).astype(np.uint8) * 255).save(OUT / 'ortho-mask.png')


def sample(h, bounds, n, e, nn):
    """Bilinear height at UTM points from a north-up grid."""
    px = (e - bounds[0]) / (bounds[2] - bounds[0]) * n - 0.5
    py = (bounds[3] - nn) / (bounds[3] - bounds[1]) * n - 0.5
    x0 = np.clip(np.floor(px).astype(int), 0, n - 2)
    y0 = np.clip(np.floor(py).astype(int), 0, n - 2)
    fx, fy = np.clip(px - x0, 0, 1), np.clip(py - y0, 0, 1)
    top = h[y0, x0] * (1 - fx) + h[y0, x0 + 1] * fx
    bot = h[y0 + 1, x0] * (1 - fx) + h[y0 + 1, x0 + 1] * fx
    return top * (1 - fy) + bot * fy


WALLS = np.array([[236, 228, 210], [232, 214, 178], [240, 236, 226], [226, 196, 160],
                  [236, 206, 186], [214, 206, 192], [244, 226, 190]], np.uint8)
ROOF_TILE, ROOF_FLAT = np.array([168, 92, 66], np.uint8), np.array([150, 148, 142], np.uint8)
DEFAULT_H = {'house': 7, 'detached': 7, 'semidetached_house': 7, 'terrace': 8, 'residential': 9,
             'apartments': 13, 'hotel': 15, 'church': 14, 'cathedral': 22, 'industrial': 8,
             'warehouse': 8, 'commercial': 9, 'retail': 6, 'garage': 3, 'garages': 3, 'shed': 3,
             'roof': 4, 'hut': 3, 'cabin': 3, 'greenhouse': 3, 'school': 11}


def metres(v):
    try:
        return float(str(v).replace(',', '.').replace('m', '').strip())
    except ValueError:
        return None


def varint(v):
    """int32 array -> zigzag LEB128 bytes (7 bits per byte, high bit = more): most deltas fit in one or two bytes."""
    v = np.asarray(v, np.int64).ravel()
    u = ((v << 1) ^ (v >> 31)) & 0xffffffff
    n = 1 + sum((u >= 1 << 7 * k).astype(np.int64) for k in range(1, 5))
    start = np.cumsum(n) - n
    out = np.zeros(int(n.sum()), np.uint8)
    for k in range(5):
        m = n > k
        out[start[m] + k] = ((u[m] >> 7 * k) & 127) | np.where(n[m] > k + 1, 128, 0)
    return out.tobytes()


def building_height(p, seed):
    h = metres(p.get('height'))
    if h and 2 <= h <= 200:
        return h
    lv = metres(p.get('building:levels'))
    if lv and 0 < lv < 60:
        return lv * 3.2 + 1.0
    return DEFAULT_H.get(p.get('building'), 6.5) + (seed % 300) / 100.0 - 1.0


def buildings(h, coast):
    src = DATA / 'buildings.geojson'
    if not src.exists():
        return 0
    cx, cz = coast['a']
    ix, iz = coast['inland']
    from pyproj import Transformer
    to_utm = Transformer.from_crs('EPSG:4326', 'EPSG:32632', always_xy=True)
    rings_out, ring_sizes, heads, pts = [], [], [], []
    count = 0
    for f in json.loads(src.read_text())['features']:
        g, props = f['geometry'], f.get('properties') or {}
        polys = [g['coordinates']] if g['type'] == 'Polygon' else g['coordinates'] if g['type'] == 'MultiPolygon' else []
        seed = zlib.crc32(json.dumps(g['coordinates'][0][:2]).encode())
        height = building_height(props, seed)
        flat = props.get('roof:shape') == 'flat' or props.get('building') in ('apartments', 'industrial', 'warehouse', 'commercial', 'retail', 'hotel', 'school')
        for rings in polys:
            rings = [np.array(r, np.float64)[:-1] for r in rings if len(r) >= 4]
            if not rings:
                continue
            utm = [np.column_stack(to_utm.transform(r[:, 0], r[:, 1])) for r in rings]
            ext = utm[0]
            area = 0.5 * abs(np.dot(ext[:, 0], np.roll(ext[:, 1], 1)) - np.dot(ext[:, 1], np.roll(ext[:, 0], 1)))
            inland = (ext[0, 0] - E0 - cx) * ix + (N0 - ext[0, 1] - cz) * iz
            # shortcut: from the sea, sheds and anything >9 km inland are sub-pixel or behind the ridge; widen for aerial views
            if area < 30 or not -1000 < inland < 9000:
                continue
            ground = sample(h, NEAR, NEAR_N, ext[:, 0], ext[:, 1])
            if np.all(ground <= 0):   # footprint fully at sea: bad data or a pier
                continue
            base = float(ground.min()) - 1.0
            rings_out.append(len(utm))
            heads.append((round(base * 10), round((height + 1.0) * 10), seed % len(WALLS), flat))
            for r in utm:
                ring_sizes.append(len(r))
                pts.append(np.round(np.column_stack([r[:, 0] - E0, N0 - r[:, 1]]) * 10).astype(np.int64))
            count += 1
    # Footprints only: the browser extrudes and triangulates them (web/main.js). Coordinates in 0.1 m, delta-coded,
    # then varint-coded at the end of the file.
    xy = np.diff(np.vstack(pts), axis=0, prepend=[[0, 0]]).astype('<i4')
    head = np.array(heads, np.int64)
    assert max(rings_out) < 256 and max(ring_sizes) < 65536
    # widest types first so every typed array in the browser starts aligned; the varint bytes last
    parts = [np.array(ring_sizes, '<u2'), head[:, 0].astype('<i2'), head[:, 1].astype('<u2'),
             np.array(rings_out, '<u1'), head[:, 2].astype('<u1'), head[:, 3].astype('<u1')]
    (OUT / 'buildings.bin').write_bytes(zlib.compress(b''.join(x.tobytes() for x in parts) + varint(xy), 9))
    print(f'  edifici: {count}, anelli: {len(ring_sizes)}, vertici: {len(xy)}')
    return dict(count=count, rings=len(ring_sizes), vertices=len(xy), walls=WALLS.tolist(),
                roofs=[ROOF_TILE.tolist(), ROOF_FLAT.tolist()])


def coastline(h):
    """Straight line fitted to the shoreline from Bocca di Magra to Viareggio, in world metres."""
    from pyproj import Transformer
    to_utm = Transformer.from_crs('EPSG:4326', 'EPSG:32632', always_xy=True)
    a = np.array(to_utm.transform(9.985, 44.047))   # Bocca di Magra
    b = np.array(to_utm.transform(10.247, 43.852))  # Viareggio
    along = (b - a) / np.linalg.norm(b - a)
    inland = np.array([-along[1], along[0]])       # left of the SE heading = NE
    if inland[1] < 0:
        inland = -inland
    shore = []
    for s in np.arange(0, np.linalg.norm(b - a), 250.0):
        t = np.arange(-6000, 6000, 12.5)
        pts = a + along * s + inland * t[:, None]
        land = sample(h, NEAR, NEAR_N, pts[:, 0], pts[:, 1]) > 0
        run = np.convolve(land, np.ones(2), 'valid') == 2   # 25 m of land: catches breakwaters and piers
        if run.any() and not land[0]:
            shore.append(pts[np.argmax(run)])
    shore = np.array(shore)
    centre = shore.mean(0)
    direction = np.linalg.svd(shore - centre)[2][0]
    direction *= np.sign(direction @ along)
    ends = [centre + direction * ((p - centre) @ direction) for p in (shore[0], shore[-1])]
    normal = np.array([-direction[1], direction[0]]) * np.sign(np.array([-direction[1], direction[0]]) @ inland)
    resid = np.abs((shore - centre) @ normal)
    print(f'  costa: {len(shore)} punti, scarto medio dalla retta {resid.mean():.0f} m')
    # Shore offset from the line (m, + inland), sampled along it; rolling min keeps the boat off headlands.
    length = np.linalg.norm(ends[1] - ends[0])
    u = (shore - ends[0]) @ direction / length
    profile = np.interp(np.linspace(0, 1, 201), u, (shore - ends[0]) @ normal)
    profile = np.array([profile[max(i - 8, 0):i + 9].min() for i in range(len(profile))])
    world = lambda p: [round(p[0] - E0, 1), round(N0 - p[1], 1)]
    # inland as a world-frame direction: east stays x, north becomes -z
    return dict(a=world(ends[0]), b=world(ends[1]), inland=[round(normal[0], 5), round(-normal[1], 5)],
                shore=[round(x) for x in profile])


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    print('Rilievo')
    near = heights(NEAR, NEAR_N, 'near')
    heights(FAR, FAR_N, 'far')
    print('Ortofoto')
    ortho_bounds = ortho('ortho')
    coast_bounds = ortho('ortho_coast')
    if ortho_bounds:
        ortho_mask()
    coast = coastline(near)
    print('Edifici')
    town = buildings(near, coast)
    meta = dict(origin=[E0, N0], near=dict(bounds=NEAR, n=NEAR_N), far=dict(bounds=FAR, n=FAR_N),
                heightStep=H_STEP, ortho=ortho_bounds, orthoCoast=coast_bounds,
                regionalDtm=(DATA / 'dtm10_utm.tif').exists(), buildings=town, coast=coast)
    (OUT / 'meta.json').write_text(json.dumps(meta, indent=1))
    assert np.isclose(sample(near, NEAR, NEAR_N, np.array([E0]), np.array([N0]))[0], near[NEAR_N // 2, NEAR_N // 2], atol=5)


if __name__ == '__main__':
    main()
