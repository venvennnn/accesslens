#!/usr/bin/env python3
"""Build an AccessLens walking graph from OpenStreetMap.

Missing OSM tags are written as JSON null. They are never replaced with a
guess such as "paved" or a flat grade. Population cells are written only when
a WorldPop GeoTIFF is passed in. Without that file the population array is
empty and the app shows population as unknown.

Example:
  python build_graph.py \\
    --bbox 101.082,4.592,101.098,4.606 \\
    --worldpop ~/Downloads/mys_ppp_2020.tif \\
    --worldpop65 ~/Downloads/mys_ppp_65plus.tif \\
    --out ../web/public/data/graph.json
"""

from __future__ import annotations

import argparse
import json
import math
import os
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterable

import networkx as nx
import numpy as np
import osmnx as ox
import rasterio
from rasterio.windows import from_bounds
from shapely.geometry import Point
from shapely.geometry.base import BaseGeometry


WAY_TAGS = (
    "highway",
    "surface",
    "footway",
    "crossing",
    "incline",
    "width",
    "kerb",
    "wheelchair",
    "lit",
)


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Build an AccessLens graph.json")
    area = parser.add_mutually_exclusive_group(required=True)
    area.add_argument("--place", help='Place name, e.g. "Ipoh, Perak, Malaysia"')
    area.add_argument("--bbox", help="minx,miny,maxx,maxy in EPSG:4326")
    parser.add_argument("--worldpop", help="WorldPop population GeoTIFF (100 m)")
    parser.add_argument("--worldpop65", help="Optional WorldPop 65+ GeoTIFF")
    parser.add_argument("--dem", help="Optional DEM GeoTIFF used only for grade")
    parser.add_argument("--out", required=True, help="Output graph.json path")
    return parser.parse_args()


def parse_bbox(raw: str) -> tuple[float, float, float, float]:
    parts = [float(p.strip()) for p in raw.split(",")]
    if len(parts) != 4:
        raise SystemExit("--bbox must be minx,miny,maxx,maxy")
    minx, miny, maxx, maxy = parts
    if not (minx < maxx and miny < maxy):
        raise SystemExit("--bbox min must be less than max")
    return (minx, miny, maxx, maxy)


def configure_osmnx() -> None:
    extra = [tag for tag in WAY_TAGS if tag not in ox.settings.useful_tags_way]
    ox.settings.useful_tags_way = list(ox.settings.useful_tags_way) + extra
    if "walk" not in ox.settings.bidirectional_network_types:
        ox.settings.bidirectional_network_types.append("walk")
    ox.settings.requests_timeout = 180
    # The public Overpass endpoint is the default. Set OVERPASS_URL when that
    # host is blocked; the value is the API root, without "/interpreter".
    override = os.environ.get("OVERPASS_URL")
    if override:
        ox.settings.overpass_url = override


def load_graph(args: argparse.Namespace) -> nx.MultiGraph:
    configure_osmnx()
    if args.place:
        graph = ox.graph_from_place(args.place, network_type="walk")
        area = args.place
    else:
        bbox = parse_bbox(args.bbox)
        graph = ox.graph_from_bbox(bbox, network_type="walk")
        area = args.bbox
    undirected = ox.convert.to_undirected(graph)
    undirected.graph["area_label"] = area
    return undirected


def json_null(value: object) -> object:
    if value is None:
        return None
    if isinstance(value, float) and math.isnan(value):
        return None
    if isinstance(value, str):
        text = value.strip()
        return text if text else None
    if isinstance(value, (list, tuple)):
        return json_null(value[0]) if value else None
    return value


def as_bool_tag(value: object, truthy: set[str], falsy: set[str]) -> bool | None:
    raw = json_null(value)
    if raw is None:
        return None
    text = str(raw).strip().lower()
    if text in truthy:
        return True
    if text in falsy:
        return False
    return None


def edge_attr(data: dict, key: str) -> object:
    return json_null(data.get(key))


def linestring_coords(data: dict, u_xy: tuple[float, float], v_xy: tuple[float, float]) -> list[list[float]] | None:
    geom = data.get("geometry")
    if geom is None:
        return None
    try:
        coords = list(geom.coords)
    except Exception:
        return None
    if len(coords) < 2:
        return None
    # OSM geometries are (x, y) = (lng, lat). Drop the geometry when it is
    # just the two endpoints; the client reconstructs those from the nodes.
    simplified = [[round(x, 7), round(y, 7)] for x, y in coords]
    if simplified == [list(u_xy), list(v_xy)] or simplified == [list(v_xy), list(u_xy)]:
        return None
    return simplified


def build_topology(graph: nx.MultiGraph) -> tuple[list, list, dict[int, int]]:
    osm_ids = list(graph.nodes)
    index_of = {osm_id: i for i, osm_id in enumerate(osm_ids)}
    nodes: list[list[float]] = []
    for osm_id in osm_ids:
        data = graph.nodes[osm_id]
        lng = float(data["x"])
        lat = float(data["y"])
        nodes.append([round(lng, 7), round(lat, 7)])

    edges = []
    for u, v, key, data in graph.edges(keys=True, data=True):
        ui = index_of[u]
        vi = index_of[v]
        highway = edge_attr(data, "highway")
        highway_text = str(highway).lower() if isinstance(highway, str) else None
        steps: bool | None
        if highway_text is None:
            steps = None
        else:
            steps = highway_text == "steps" or "steps" in highway_text.split(";")
        crossing = as_bool_tag(
            data.get("crossing"),
            truthy={"yes", "true", "marked", "uncontrolled", "traffic_signals", "zebra", "unmarked"},
            falsy={"no", "false"},
        )
        # A dedicated crossing way is known even when the crossing tag is absent.
        if crossing is None and highway_text in {"crossing", "footway"} and str(edge_attr(data, "footway") or "") == "crossing":
            crossing = True
        lit = as_bool_tag(
            data.get("lit"),
            truthy={"yes", "true", "24/7", "sunset-sunrise", "automatic"},
            falsy={"no", "false"},
        )
        length = data.get("length")
        try:
            length_m = float(length)
        except (TypeError, ValueError):
            length_m = None
        if length_m is None or not math.isfinite(length_m) or length_m <= 0:
            length_m = haversine_m(nodes[ui][0], nodes[ui][1], nodes[vi][0], nodes[vi][1])
        record = {
            "id": f"{ui}_{vi}_{key}",
            "u": ui,
            "v": vi,
            "len": round(length_m, 2),
            "grade": None,
            "highway": highway if isinstance(highway, str) else None,
            "surface": edge_attr(data, "surface") if isinstance(edge_attr(data, "surface"), str) else None,
            "footway": edge_attr(data, "footway") if isinstance(edge_attr(data, "footway"), str) else None,
            "crossing": crossing,
            "steps": steps,
            "incline": edge_attr(data, "incline") if isinstance(edge_attr(data, "incline"), str) else None,
            "width": edge_attr(data, "width") if isinstance(edge_attr(data, "width"), str) else None,
            "kerb": edge_attr(data, "kerb") if isinstance(edge_attr(data, "kerb"), str) else None,
            "wheelchair": edge_attr(data, "wheelchair") if isinstance(edge_attr(data, "wheelchair"), str) else None,
            "lit": lit,
        }
        geom = linestring_coords(data, (nodes[ui][0], nodes[ui][1]), (nodes[vi][0], nodes[vi][1]))
        if geom is not None:
            record["geometry"] = geom
        edges.append(record)
    return nodes, edges, index_of


def haversine_m(lng1: float, lat1: float, lng2: float, lat2: float) -> float:
    radius = 6371000.0
    p1 = math.radians(lat1)
    p2 = math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * radius * math.asin(min(1.0, math.sqrt(a)))


def make_projector(nodes: list[list[float]]):
    if not nodes:
        raise SystemExit("Graph has no nodes")
    lat0 = math.radians(float(np.mean([node[1] for node in nodes])))
    cos_lat = math.cos(lat0)
    node_x = np.array([math.radians(lng) * cos_lat * 6371000.0 for lng, _lat in nodes])
    node_y = np.array([math.radians(lat) * 6371000.0 for _lng, lat in nodes])
    return cos_lat, node_x, node_y


def nearest_indices(cos_lat: float, node_x: np.ndarray, node_y: np.ndarray, lngs: np.ndarray, lats: np.ndarray) -> np.ndarray:
    query_x = np.radians(lngs) * cos_lat * 6371000.0
    query_y = np.radians(lats) * 6371000.0
    chosen = np.empty(len(lngs), dtype=np.int64)
    # Chunk the query so a country-scale raster cannot allocate a dense distance matrix.
    step = 4096
    for start in range(0, len(lngs), step):
        stop = min(len(lngs), start + step)
        dx = query_x[start:stop, None] - node_x[None, :]
        dy = query_y[start:stop, None] - node_y[None, :]
        chosen[start:stop] = np.argmin(dx * dx + dy * dy, axis=1)
    return chosen


def poi_kind(row: dict) -> str | None:
    amenity = row.get("amenity")
    if isinstance(amenity, str):
        if amenity in {"hospital", "clinic", "doctors", "pharmacy", "bench"}:
            return amenity
        if amenity == "toilets":
            return "toilet"
    highway = row.get("highway")
    if highway == "bus_stop":
        return "bus_stop"
    leisure = row.get("leisure")
    if leisure == "park":
        return "park"
    return None


def representative_point(geom: BaseGeometry) -> Point | None:
    if geom is None or geom.is_empty:
        return None
    if geom.geom_type == "Point":
        return geom
    point = geom.representative_point()
    if point.is_empty:
        return None
    return point


def load_pois(args: argparse.Namespace, nodes: list[list[float]], projector) -> list[dict]:
    tags = {
        "amenity": ["hospital", "clinic", "doctors", "pharmacy", "toilets", "bench"],
        "highway": "bus_stop",
        "leisure": "park",
    }
    if args.place:
        frame = ox.features_from_place(args.place, tags)
    else:
        frame = ox.features_from_bbox(parse_bbox(args.bbox), tags)
    pois: list[dict] = []
    if frame is None or frame.empty:
        return pois
    for idx, row in frame.iterrows():
        kind = poi_kind(row.to_dict())
        if kind is None:
            continue
        geom = row.geometry
        point = representative_point(geom)
        if point is None:
            continue
        element = idx[0] if isinstance(idx, tuple) else "way"
        osmid = idx[1] if isinstance(idx, tuple) else idx
        name = json_null(row.get("name")) if "name" in row else None
        cos_lat, node_x, node_y = projector
        node = int(
            nearest_indices(
                cos_lat,
                node_x,
                node_y,
                np.array([float(point.x)]),
                np.array([float(point.y)]),
            )[0]
        )
        pois.append(
            {
                "id": f"osm:{element}/{osmid}",
                "kind": kind,
                "name": name if isinstance(name, str) else None,
                "node": node,
            }
        )
    return pois


def iter_population_cells(path: str, nodes: list[list[float]]) -> Iterable[tuple[float, float, float]]:
    lngs = [n[0] for n in nodes]
    lats = [n[1] for n in nodes]
    pad = 0.002
    minx, maxx = min(lngs) - pad, max(lngs) + pad
    miny, maxy = min(lats) - pad, max(lats) + pad
    with rasterio.open(path) as src:
        west, south, east, north = rasterio.warp.transform_bounds("EPSG:4326", src.crs, minx, miny, maxx, maxy)
        window = from_bounds(west, south, east, north, transform=src.transform)
        window = window.intersection(rasterio.windows.Window(0, 0, src.width, src.height))
        if window.width <= 0 or window.height <= 0:
            return
        data = src.read(1, window=window, masked=True)
        transform = src.window_transform(window)
        height, width = data.shape
        for row in range(height):
            for col in range(width):
                value = data[row, col]
                if np.ma.is_masked(value):
                    continue
                pop = float(value)
                if not math.isfinite(pop) or pop <= 0:
                    continue
                x, y = transform * (col + 0.5, row + 0.5)
                lng, lat = rasterio.warp.transform(src.crs, "EPSG:4326", [x], [y])
                yield float(lng[0]), float(lat[0]), pop


def assign_population(nodes: list[list[float]], projector, pop_path: str | None, pop65_path: str | None) -> list[dict]:
    if not pop_path:
        return []
    cos_lat, node_x, node_y = projector
    totals: dict[int, dict[str, float | None]] = {}

    def accumulate(path: str, field: str) -> None:
        cells = list(iter_population_cells(path, nodes))
        if not cells:
            return
        lngs = np.array([cell[0] for cell in cells])
        lats = np.array([cell[1] for cell in cells])
        values = [cell[2] for cell in cells]
        owners = nearest_indices(cos_lat, node_x, node_y, lngs, lats)
        for owner, pop in zip(owners, values):
            bucket = totals.setdefault(int(owner), {"pop": 0.0, "pop65": None})
            if field == "pop":
                bucket["pop"] = float(bucket["pop"] or 0) + pop
            else:
                current = bucket["pop65"]
                bucket["pop65"] = (0.0 if current is None else float(current)) + pop

    accumulate(pop_path, "pop")
    if pop65_path:
        accumulate(pop65_path, "pop65")
    records = []
    for node, bucket in sorted(totals.items()):
        pop = round(float(bucket["pop"] or 0), 3)
        if pop <= 0 and bucket["pop65"] is None:
            continue
        record: dict = {"node": node, "pop": pop, "pop65": None}
        if pop65_path is not None:
            record["pop65"] = round(float(bucket["pop65"] or 0), 3)
        records.append(record)
    return records


def apply_grade(nodes: list[list[float]], edges: list[dict], dem_path: str | None) -> None:
    if not dem_path:
        return
    points: list[tuple[float, float]] = []
    for edge in edges:
        u = nodes[edge["u"]]
        v = nodes[edge["v"]]
        points.append((u[0], u[1]))
        points.append((v[0], v[1]))
    samples = sample_elevations(dem_path, points)
    for i, edge in enumerate(edges):
        z1 = samples[i * 2]
        z2 = samples[i * 2 + 1]
        length = float(edge["len"])
        if z1 is None or z2 is None or length <= 0:
            edge["grade"] = None
        else:
            edge["grade"] = round(abs(z2 - z1) / length, 4)


def sample_elevations(path: str, lnglat: list[tuple[float, float]]) -> list[float | None]:
    if not lnglat:
        return []
    with rasterio.open(path) as src:
        xs, ys = zip(*lnglat)
        if src.crs and str(src.crs) != "EPSG:4326":
            xs, ys = rasterio.warp.transform("EPSG:4326", src.crs, list(xs), list(ys))
        values = list(src.sample(zip(xs, ys)))
        nodata = src.nodata
        out: list[float | None] = []
        for raw in values:
            value = float(raw[0])
            if not math.isfinite(value) or (nodata is not None and value == float(nodata)):
                out.append(None)
            else:
                out.append(value)
        return out


def missing_share(edges: list[dict], field: str) -> float:
    if not edges:
        return 1.0
    missing = sum(1 for edge in edges if edge.get(field) is None)
    return missing / len(edges)


def main() -> None:
    args = parse_args()
    graph = load_graph(args)
    nodes, edges, _index = build_topology(graph)
    projector = make_projector(nodes)
    try:
        pois = load_pois(args, nodes, projector)
    except Exception as exc:
        print(f"POI download failed ({exc}). Writing the graph with no POIs.")
        pois = []
    population = assign_population(nodes, projector, args.worldpop, args.worldpop65)
    apply_grade(nodes, edges, args.dem)
    total_pop = round(sum(item["pop"] for item in population), 3) if population else None
    document = {
        "meta": {
            "area": graph.graph.get("area_label"),
            "source": "OpenStreetMap via osmnx",
            "built": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "crs": "EPSG:4326",
            "hasPopulation": bool(population),
            "hasPop65": bool(args.worldpop65) and any(item.get("pop65") is not None for item in population),
            "hasGrade": bool(args.dem),
        },
        "nodes": nodes,
        "edges": edges,
        "pois": pois,
        "population": population,
    }
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(document, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
    print(f"area: {document['meta']['area']}")
    print(f"nodes: {len(nodes)}")
    print(f"edges: {len(edges)}")
    print(f"pois: {len(pois)}")
    print(f"population total: {total_pop if total_pop is not None else 'unknown (no WorldPop raster)'}")
    print(f"pop65: {'included' if document['meta']['hasPop65'] else 'null (no 65+ raster)'}")
    print(f"grade: {'from DEM' if args.dem else 'null (no DEM)'}")
    for field in ("surface", "footway", "crossing", "incline", "width", "kerb", "wheelchair", "lit", "grade"):
        share = missing_share(edges, field)
        print(f"missing {field}: {share:.1%} of edges")


if __name__ == "__main__":
    main()
