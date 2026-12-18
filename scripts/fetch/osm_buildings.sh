#!/bin/bash
# Download OSM buildings (ways + multipolygon relations) for the AOI from overpass-api.de in 3x3 sub-boxes,
# with exponential backoff (the public server is often at capacity; it rejects requests without a User-Agent).
OUT=$1; mkdir -p "$OUT"
ok(){ [ -s "$1" ] && head -c 200 "$1" | grep -q '"version"' && grep -q '"elements"' "$1" && ! grep -q '"remark"' "$1"; }
i=0
for lat in "43.745 43.90" "43.90 44.055" "44.055 44.21"; do for lon in "9.80 10.015" "10.015 10.23" "10.23 10.445"; do
  read s n <<< "$lat"; read w e <<< "$lon"; i=$((i+1)); f="$OUT/b$i.json"
  ok "$f" && continue
  Q="[out:json][timeout:600];(way[\"building\"]($s,$w,$n,$e);relation[\"building\"][\"type\"=\"multipolygon\"]($s,$w,$n,$e););out geom;"
  wait=15
  for attempt in 1 2 3 4 5 6 7 8; do
    curl -sS -m 700 -A "geodata-fetch/0.1 (curl)" -o "$f" --data-urlencode "data=$Q" "https://overpass-api.de/api/interpreter"
    ok "$f" && { echo "box $i ok $(wc -c < "$f")"; break; }
    echo "box $i attempt $attempt failed: $(head -c 120 "$f" | tr '\n' ' ')"; sleep $wait; wait=$((wait*2)); [ $wait -gt 300 ] && wait=300
  done
done; done
