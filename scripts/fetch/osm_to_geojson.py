"""Merge Overpass `out geom` JSON files into one GeoJSON of building polygons inside the AOI.

usage: osm_to_geojson.py OUT.geojson IN1.json [IN2.json ...]
Dedupes by (type, id), stitches multipolygon member ways into closed rings, keeps features whose
centroid (EPSG:32632) is inside the AOI.
"""
import json, sys
from pyproj import Transformer

AOI = (565000, 4845000, 615000, 4895000)
KEEP = ("building", "height", "building:levels", "roof:shape", "min_height", "building:min_level",
        "roof:height", "roof:levels", "name")
to_utm = Transformer.from_crs(4326, 32632, always_xy=True)


def stitch(ways):
    """Join open way segments end-to-end into closed rings; drop what cannot close."""
    rings, segs = [], [list(w) for w in ways if len(w) >= 2]
    while segs:
        ring = segs.pop(0)
        while ring[0] != ring[-1]:
            for k, s in enumerate(segs):
                if s[0] == ring[-1]:
                    ring += s[1:]
                elif s[-1] == ring[-1]:
                    ring += s[::-1][1:]
                elif s[-1] == ring[0]:
                    ring = s[:-1] + ring
                elif s[0] == ring[0]:
                    ring = s[::-1][:-1] + ring
                else:
                    continue
                segs.pop(k)
                break
            else:
                break  # cannot close
        if ring[0] == ring[-1] and len(ring) >= 4:
            rings.append(ring)
    return rings


def area(r):
    return sum(x0 * y1 - x1 * y0 for (x0, y0), (x1, y1) in zip(r, r[1:])) / 2


def inside(r):
    xs, ys = zip(*r[:-1])
    x, y = to_utm.transform(sum(xs) / len(xs), sum(ys) / len(ys))
    return AOI[0] <= x < AOI[2] and AOI[1] <= y < AOI[3]


def ring_contains(ring, pt):
    x, y, c = pt[0], pt[1], False
    for (x0, y0), (x1, y1) in zip(ring, ring[1:]):
        if (y0 > y) != (y1 > y) and x < (x1 - x0) * (y - y0) / (y1 - y0) + x0:
            c = not c
    return c


def main(out, inputs):
    seen, feats = set(), []
    for f in inputs:
        for el in json.load(open(f))["elements"]:
            key = (el["type"], el["id"])
            if key in seen:
                continue
            seen.add(key)
            props = {k: v for k, v in el.get("tags", {}).items() if k in KEEP}
            props["osm_id"] = f"{el['type']}/{el['id']}"
            if el["type"] == "way":
                ring = [(p["lon"], p["lat"]) for p in el.get("geometry", [])]
                if len(ring) < 4 or ring[0] != ring[-1]:
                    continue
                geom = {"type": "Polygon", "coordinates": [ring]}
                outer = ring
            else:
                mem = [m for m in el.get("members", []) if m["type"] == "way" and m.get("geometry")]
                outers = stitch([[(p["lon"], p["lat"]) for p in m["geometry"]] for m in mem if m["role"] != "inner"])
                inners = stitch([[(p["lon"], p["lat"]) for p in m["geometry"]] for m in mem if m["role"] == "inner"])
                if not outers:
                    continue
                polys = [[o] for o in outers]
                for h in inners:
                    for p in polys:
                        if ring_contains(p[0], h[0]):
                            p.append(h)
                            break
                geom = ({"type": "Polygon", "coordinates": polys[0]} if len(polys) == 1
                        else {"type": "MultiPolygon", "coordinates": polys})
                outer = max(outers, key=lambda r: abs(area(r)))
            if inside(outer):
                feats.append({"type": "Feature", "properties": props, "geometry": geom})
    json.dump({"type": "FeatureCollection", "features": feats}, open(out, "w"), separators=(",", ":"))
    print("features:", len(feats), "relations:", sum(f["properties"]["osm_id"].startswith("relation") for f in feats))


if __name__ == "__main__":
    # self-check: two half-rings stitch into one closed ring
    assert stitch([[(0, 0), (1, 0), (1, 1)], [(0, 0), (0, 1), (1, 1)]]) == [[(0, 0), (1, 0), (1, 1), (0, 1), (0, 0)]]
    main(sys.argv[1], sys.argv[2:])
