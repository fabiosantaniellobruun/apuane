"""Fetch Regione Toscana WMS tiles with curl (retrying truncated responses) and mosaic them.

usage:
  wms_mosaic.py dtm   DATA_DIR
  wms_mosaic.py ortho DATA_DIR NAME minE minN maxE maxN PIXEL_M
"""
import json, os, subprocess, sys
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO

import numpy as np
import rasterio
from rasterio.transform import from_origin
from rasterio.warp import reproject, Resampling
from PIL import Image

Image.MAX_IMAGE_PIXELS = None
AOI = (565000, 4845000, 615000, 4895000)
DTM_URL = ("http://www502.regione.toscana.it/wmsraster/com.rt.wms.RTmap/wms?map=wmsmorfologia"
           "&service=WMS&request=GetMap&version=1.3.0&styles=&layers=rt_morfologia.iddtm.10m.rt&format=image/tiff")
OFC_LAYER = "rt_ofc.5k24.32bit"
OFC_URL = ("http://www502.regione.toscana.it/ows_ofc/com.rt.wms.RTmap/wms?map=owsofc_rt"
           f"&service=WMS&request=GetMap&version=1.3.0&styles=&layers={OFC_LAYER}&format=image/jpeg")


def fetch(url, path, check):
    """curl with retries. Plain http on purpose: via the sandbox proxy, https responses from this server get cut short (curl exit 18)."""
    if os.path.exists(path):
        try:
            check(path)
            return
        except Exception:
            os.remove(path)
    for attempt in range(8):
        r = subprocess.run(["curl", "-sS", "--http1.1", "-m", "180", "-o", path + ".part", url])
        if r.returncode == 0:
            try:
                check(path + ".part")
                os.replace(path + ".part", path)
                return
            except Exception as e:
                print("bad tile", path, e, flush=True)
    raise RuntimeError(f"failed after retries: {url}")


def check_tif(p):
    with rasterio.open(p) as r:
        r.read(1)


def check_jpg(p):
    with Image.open(p) as im:
        im.load()


def dtm(data):
    tiles = os.path.join(data, "dl", "dtm_tiles"); os.makedirs(tiles, exist_ok=True)
    # Fetch in EPSG:3003 (Gauss-Boaga, the layer's native CRS) on a 10 m grid covering the AOI, then warp bilinearly.
    x0, y0, x1, y1, res, T = 1564000, 4844000, 1616000, 4896000, 10, 1000
    nx, ny = (x1 - x0) // (res * T) + 1, (y1 - y0) // (res * T) + 1
    W, H = nx * T, ny * T
    src = np.full((H, W), np.nan, np.float32)
    jobs = []
    for j in range(ny):
        for i in range(nx):
            bx0, by1 = x0 + i * T * res, y1 - j * T * res
            bbox = f"{bx0},{by1 - T * res},{bx0 + T * res},{by1}"
            jobs.append((i, j, f"{DTM_URL}&crs=EPSG:3003&bbox={bbox}&width={T}&height={T}",
                         os.path.join(tiles, f"dtm_{i}_{j}.tif")))
    with ThreadPoolExecutor(4) as ex:
        list(ex.map(lambda a: fetch(a[2], a[3], check_tif), jobs))
    for i, j, _, p in jobs:
        with rasterio.open(p) as r:
            a = r.read(1).astype(np.float32)
            nd = r.nodata
        a[(a <= -9000) | (a == nd)] = np.nan
        src[j * T:(j + 1) * T, i * T:(i + 1) * T] = a
    dst = np.full((5000, 5000), np.nan, np.float32)
    dst_tr = from_origin(AOI[0], AOI[3], 10, 10)
    reproject(src, dst, src_transform=from_origin(x0, y1, res, res), src_crs="EPSG:3003",
              src_nodata=np.nan, dst_transform=dst_tr, dst_crs="EPSG:32632", dst_nodata=np.nan,
              resampling=Resampling.bilinear)
    out = os.path.join(data, "dtm10_utm.tif")
    with rasterio.open(out, "w", driver="GTiff", width=5000, height=5000, count=1, dtype="float32",
                       crs="EPSG:32632", transform=dst_tr, nodata=np.nan, compress="deflate",
                       predictor=3, tiled=True) as w:
        w.write(dst, 1)
    print("wrote", out)


def ortho(data, name, e0, n0, e1, n1, px):
    tiles = os.path.join(data, "dl", "ortho_tiles", name); os.makedirs(tiles, exist_ok=True)
    W, H = round((e1 - e0) / px), round((n1 - n0) / px)
    T = 1024
    M = 64  # extra px on the left, cropped away: the server stamps a vertical "Fonte dei dati" label at x~10-30
    nx, ny = -(-W // T), -(-H // T)
    jobs = []
    for j in range(ny):
        for i in range(nx):
            w, h = min(T, W - i * T), min(T, H - j * T)
            bx0, by1 = e0 + i * T * px, n1 - j * T * px
            bbox = f"{bx0 - M * px},{by1 - h * px},{bx0 + w * px},{by1}"
            jobs.append((i, j, f"{OFC_URL}&crs=EPSG:32632&bbox={bbox}&width={w + M}&height={h}",
                         os.path.join(tiles, f"t_{i}_{j}.jpg")))
    done = [0]

    def run(a):
        fetch(a[2], a[3], check_jpg)
        done[0] += 1
        if done[0] % 20 == 0:
            print(f"{name}: {done[0]}/{len(jobs)}", flush=True)
    with ThreadPoolExecutor(4) as ex:
        list(ex.map(run, jobs))
    mosaic = Image.new("RGB", (W, H))
    for i, j, _, p in jobs:
        with Image.open(p) as im:
            mosaic.paste(im.convert("RGB").crop((M, 0, im.width, im.height)), (i * T, j * T))
    mosaic.save(os.path.join(data, f"{name}.jpg"), quality=88, optimize=True)
    meta = {"crs": "EPSG:32632", "bounds": [e0, n0, e1, n1], "width": W, "height": H, "pixel_m": px,
            "source": ("Regione Toscana, Geoscopio WMS http://www502.regione.toscana.it/ows_ofc/com.rt.wms.RTmap/wms?map=owsofc_rt, "
                       f"layer {OFC_LAYER} (Ortofoto 2024/2025 RGB, GSD 20 cm, flight CGR SpA), resampled by the WMS server"),
            "license": "CC BY 4.0 (metadata record r_toscan:de032cbd-a3d9-45dd-bdfe-338ee729e424)",
            "attribution": "Ortofoto 2024/2025 \u00a9 Regione Toscana (CC BY 4.0)",
            "nodata": "outside coverage (sea, Liguria) is white 255,255,255; do NOT mask by white (marble quarries are near-white) - use the NaN mask of dtm10_utm.tif as land mask"}
    json.dump(meta, open(os.path.join(data, f"{name}.json"), "w"), indent=1)
    mosaic.resize((1024, round(1024 * H / W)), Image.LANCZOS).save(os.path.join(data, "preview", f"{name}_preview.png"))
    print("wrote", name, W, H)


if __name__ == "__main__":
    if sys.argv[1] == "dtm":
        dtm(sys.argv[2])
    else:
        ortho(sys.argv[2], sys.argv[3], *map(float, sys.argv[4:9]))
