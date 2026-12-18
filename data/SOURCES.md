# Data sources

AOI: EPSG:32632, E 565000–615000, N 4845000–4895000 (50 × 50 km).
Scripts: `scripts/fetch/wms_mosaic.py` (DTM + ortho), `scripts/fetch/osm_buildings.sh` + `scripts/fetch/osm_to_geojson.py` (buildings).
Raw tiles are cached in `data/dl/`, so you can delete that folder.

## dtm10_utm.tif — Regione Toscana DTM 10 m

- Service: WMS `http://www502.regione.toscana.it/wmsraster/com.rt.wms.RTmap/wms?map=wmsmorfologia`
  (GetCapabilities: `...&service=WMS&request=GetCapabilities&version=1.3.0`).
- Layer: `rt_morfologia.iddtm.10m.rt` ("DTM 10 metri orografico", derived from CTR 1:10.000, Regione Toscana – SIPT).
- How it was fetched: there is no WCS (`WCS request not enabled`). Raw float32 values come from WMS GetMap
  `format=image/tiff` in EPSG:3003. The script used 1000 × 1000 px tiles at 10 m on a 10 m grid, then warped them
  to EPSG:32632 at 10 m with bilinear resampling. Server nodata (-9999, sea and outside Tuscany) became NaN.
- Year: the service and catalogue state none. The data is derived from CTR 1:10.000, so it reflects the CTR survey
  vintage.
- Result: 5000 × 5000, float32, min −4.1 m, max 1944.4 m (Monte Pisanino), NaN ≈ 50 % (sea plus the Liguria corner
  around Sarzana, Lerici and La Spezia).
- Liguria land gap: about 206 km² of land is NaN (Copernicus > 1 m where this DTM is NaN), inside E 565000–585650,
  N 4874800–4895000 (Sarzana/Luni plain, Ameglia, Lerici, La Spezia). Fill it from Copernicus GLO-30. Over terrain
  above 300 m the two DEMs differ by RMSE 14 m and bias +5.9 m (Copernicus higher; it is a surface model). The best
  fit is within one 10 m pixel of zero shift, so there is no datum or alignment problem.
- License: CC BY 4.0. This comes from Regione Toscana's open geodata policy; the WMS declares Fees/AccessConstraints
  `none`. No dataset-specific metadata record for the 10 m DTM turned up in the RT GeoNetwork.
- Attribution: "DTM 10 m © Regione Toscana – SIPT (CC BY 4.0)".
- Not used on purpose: `rt_morfologia.iddtm.1m.irs` (DTM 1 m LiDAR). Its abstract says the data belongs to IRS s.r.l.
  and was granted to RT only for distribution to other public bodies, so it is not open data.
  `rt_morfologia.iddsm2021.1m.rt` (DSM 2021, 1 m, from image matching, RT-owned) is available if you need a surface
  model with buildings and trees.

## ortho_utm.jpg / ortho_coast_utm.jpg — Regione Toscana Ortofoto 2024/2025

- Service: WMS `http://www502.regione.toscana.it/ows_ofc/com.rt.wms.RTmap/wms?map=owsofc_rt`. The service page is
  `https://www502.regione.toscana.it/geoscopio/servizi/wms/OFC_RT.htm`.
- Layer: `rt_ofc.5k24.32bit`, "OFC 2024/2025 (GSD 20cm) di proprietà di Regione Toscana", flown by CGR SpA, full
  coverage of Tuscany. The visibility range is 1:1–1:50,000, so very coarse requests come back empty.
- Fetched with GetMap `format=image/jpeg`, `crs=EPSG:32632`, in 1024 px tiles mosaicked with Pillow and saved as
  JPEG q88.
  - `ortho_utm.jpg`: 8192 × 8192, 6.1035 m/px, full AOI.
  - `ortho_coast_utm.jpg`: 12000 × 14000, 2 m/px, E 580000–604000, N 4852000–4880000.
- The server stamps a vertical "Fonte dei dati: Regione Toscana – Base Informativa Territoriale regionale…" label at
  the left edge of every GetMap response. Each tile was requested 64 px wider on the left and cropped, so the mosaic
  has no labels. That means attribution must be shown in the app.
- Outside Tuscany (sea, Liguria) the pixels are white (255,255,255). Do not mask by white: the marble quarries
  (Carrara, Altissimo, Tambura) are near-white. Use the NaN mask of `dtm10_utm.tif` as the land mask.
- License: CC BY 4.0, from GeoNetwork record `r_toscan:de032cbd-a3d9-45dd-bdfe-338ee729e424` ("Regione Toscana –
  Ortofoto anno 2024/2025"): "La risorsa è liberamente accessibile e usabile con licenza CC BY 4.0". An old RT web
  page ("Ortofoto_WMS", now 404) mentioned CC BY-NC-ND 3.0 for the WMS. The current per-dataset metadata says CC BY 4.0.
- Attribution: "Ortofoto 2024/2025 © Regione Toscana (CC BY 4.0)".
- Not used on purpose: `rt_ofc.5k25.32bit` (2025). It is built from AGEA frames and has partial coverage.
- Liguria corner: not filled. Regione Liguria's orthophotos are AGEA-derived (geoservizi.regione.liguria.it/geoserver/M…),
  and no clearly open license turned up for them.

## buildings.geojson — OpenStreetMap

- Overpass API `https://overpass-api.de/api/interpreter`. The query was split into 3×3 lat/lon sub-boxes covering
  43.745–44.21 N, 9.80–10.445 E:
  `way["building"](bbox); relation["building"]["type"="multipolygon"](bbox); out geom;`
- Features were deduplicated by OSM type/id. Multipolygon member ways were stitched into rings. A feature was kept if
  the centroid of its outer ring (EPSG:32632) lies inside the AOI.
- Geometry: WGS84 (EPSG:4326) Polygon/MultiPolygon. Properties: `building`, `height`, `building:levels`, `roof:shape`,
  `min_height`, `building:min_level`, `roof:height`, `roof:levels`, `name` (when present), `osm_id`.
- Snapshot: OSM data as of 2026-12-18T11:38Z (`osm3s.timestamp_osm_base`).
- Result: 300,333 features (633 from multipolygon relations, 9 of them MultiPolygon). `height` is present on 137,633
  (about 46 %), `building:levels` on 3,659, `roof:shape` on 341.
- License: ODbL 1.0. Attribution: "© OpenStreetMap contributors" (https://www.openstreetmap.org/copyright).
- Possible upgrade: Regione Toscana publishes "Edificato – unità volumetriche al 2023" (record
  `r_toscan:294be9db-ba10-4e2d-a890-89f87d00f30a`), building volumes with heights from the regional topographic DB.
  It was not downloaded.
