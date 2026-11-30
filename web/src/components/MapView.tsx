import { useEffect, useRef, type ReactNode } from "react";
import maplibregl, { type GeoJSONSource, type Map } from "maplibre-gl";
import type { GraphFile, Report } from "../contracts";
import { BARRIER_LABELS } from "../contracts";
import { boundsOf } from "../routing/geo";

export interface RouteLine {
  id: string;
  coordinates: [number, number][];
  color: string;
  width: number;
  dashed: boolean;
}

interface Props {
  graph: GraphFile | null;
  routes?: RouteLine[];
  reports?: Report[];
  showBarriers?: boolean;
  showRest?: boolean;
  showSlopes?: boolean;
  showUncertain?: boolean;
  maxGrade?: number;
  fixedEdgeIds?: string[];
  is3d?: boolean;
  onToggle3d?: (value: boolean) => void;
  onPick?: (lng: number, lat: number) => void;
  onSelectReport?: (id: string) => void;
  picking?: boolean;
  overlay?: ReactNode;
}

const STYLE = "https://tiles.openfreemap.org/styles/liberty";

function emptyCollection(): GeoJSON.FeatureCollection {
  return { type: "FeatureCollection", features: [] };
}

function lineFeature(id: string, coordinates: [number, number][], properties: Record<string, string | number>): GeoJSON.Feature {
  return {
    type: "Feature",
    id,
    properties,
    geometry: { type: "LineString", coordinates },
  };
}

function stripeImage(): ImageData {
  const size = 16;
  const data = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const on = (x + y) % 8 < 3;
      const offset = (y * size + x) * 4;
      const color = on ? [234, 138, 91, 255] : [253, 230, 214, 220];
      data[offset] = color[0];
      data[offset + 1] = color[1];
      data[offset + 2] = color[2];
      data[offset + 3] = color[3];
    }
  }
  return new ImageData(data, size, size);
}

export function MapView({
  graph,
  routes = [],
  reports = [],
  showBarriers = true,
  showRest = true,
  showSlopes = false,
  showUncertain = false,
  maxGrade = 0.05,
  fixedEdgeIds = [],
  is3d = true,
  onToggle3d,
  onPick,
  onSelectReport,
  picking = false,
  overlay,
}: Props) {
  const holder = useRef<HTMLDivElement>(null);
  const mapRef = useRef<Map | null>(null);
  const markers = useRef<maplibregl.Marker[]>([]);
  const pickRef = useRef(onPick);
  const selectRef = useRef(onSelectReport);
  pickRef.current = onPick;
  selectRef.current = onSelectReport;

  useEffect(() => {
    if (!holder.current || mapRef.current) return;
    const map = new maplibregl.Map({
      container: holder.current,
      style: STYLE,
      center: [101.09, 4.597],
      zoom: 15.4,
      pitch: is3d ? 55 : 0,
      bearing: is3d ? -20 : 0,
    });
    map.on("load", () => {
      if (map.getLayer("background")) map.setPaintProperty("background", "background-color", "#EEF2F1");
      if (map.getLayer("park")) map.setPaintProperty("park", "fill-color", "#D6ECD2");
      if (map.getLayer("building-3d")) {
        map.setPaintProperty("building-3d", "fill-extrusion-color", [
          "match",
          ["get", "class"],
          "hospital",
          "#C9DDF2",
          "#FFFFFF",
        ]);
        map.setPaintProperty("building-3d", "fill-extrusion-opacity", 0.95);
      }
      if (!map.hasImage("slope-stripes")) map.addImage("slope-stripes", stripeImage());
      map.addSource("access-lines", { type: "geojson", data: emptyCollection() });
      map.addLayer({
        id: "access-casing",
        type: "line",
        source: "access-lines",
        filter: ["==", ["get", "kind"], "route"],
        paint: { "line-color": "#ffffff", "line-width": ["+", ["get", "width"], 6] },
        layout: { "line-cap": "round", "line-join": "round" },
      });
      map.addLayer({
        id: "access-routes",
        type: "line",
        source: "access-lines",
        filter: ["all", ["==", ["get", "kind"], "route"], ["!=", ["get", "dashed"], 1]],
        paint: {
          "line-color": ["get", "color"],
          "line-width": ["get", "width"],
        },
        layout: { "line-cap": "round", "line-join": "round" },
      });
      map.addLayer({
        id: "access-routes-dashed",
        type: "line",
        source: "access-lines",
        filter: ["all", ["==", ["get", "kind"], "route"], ["==", ["get", "dashed"], 1]],
        paint: {
          "line-color": ["get", "color"],
          "line-width": ["get", "width"],
          "line-dasharray": [1.2, 1],
        },
        layout: { "line-cap": "round", "line-join": "round" },
      });
      map.addLayer({
        id: "access-uncertain",
        type: "line",
        source: "access-lines",
        filter: ["==", ["get", "kind"], "uncertain"],
        paint: { "line-color": "#8AA09B", "line-width": 3, "line-dasharray": [1, 1.4] },
      });
      map.addLayer({
        id: "access-slopes",
        type: "line",
        source: "access-lines",
        filter: ["==", ["get", "kind"], "slope"],
        paint: { "line-pattern": "slope-stripes", "line-width": 8 },
      });
      map.addLayer({
        id: "access-fixed",
        type: "line",
        source: "access-lines",
        filter: ["==", ["get", "kind"], "fixed"],
        paint: { "line-color": "#0F766E", "line-width": 6 },
        layout: { "line-cap": "round", "line-join": "round" },
      });
    });
    map.on("click", (event) => {
      pickRef.current?.(event.lngLat.lng, event.lngLat.lat);
    });
    mapRef.current = map;
    return () => {
      markers.current.forEach((marker) => marker.remove());
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    map.easeTo({
      pitch: is3d ? 55 : 0,
      bearing: is3d ? -20 : 0,
      duration: reduced ? 0 : 500,
    });
  }, [is3d]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !graph) return;
    const apply = () => {
      const bounds = boundsOf(graph);
      if (!bounds) return;
      map.fitBounds(
        [
          [bounds.west, bounds.south],
          [bounds.east, bounds.north],
        ],
        { padding: 48, pitch: is3d ? 55 : 0, bearing: is3d ? -20 : 0, duration: 0 },
      );
    };
    if (map.isStyleLoaded()) apply();
    else map.once("load", apply);
  }, [graph, is3d]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const publish = () => {
      const source = map.getSource("access-lines") as GeoJSONSource | undefined;
      if (!source) return;
      const features: GeoJSON.Feature[] = [];
      if (graph) {
        const fixed = new Set(fixedEdgeIds);
        for (const edge of graph.edges) {
          const a = graph.nodes[edge.u];
          const b = graph.nodes[edge.v];
          if (!a || !b) continue;
          const coordinates = edge.geometry && edge.geometry.length > 1 ? edge.geometry : [a, b];
          if (fixed.has(edge.id)) features.push(lineFeature(edge.id, coordinates, { kind: "fixed", color: "#0F766E", width: 6, dashed: 0 }));
          if (showUncertain && (edge.surface == null || edge.grade == null)) {
            features.push(lineFeature(`${edge.id}-u`, coordinates, { kind: "uncertain", color: "#8AA09B", width: 3, dashed: 1 }));
          }
          if (showSlopes && edge.grade != null && edge.grade > maxGrade) {
            features.push(lineFeature(`${edge.id}-s`, coordinates, { kind: "slope", color: "#EA8A5B", width: 8, dashed: 0 }));
          }
        }
      }
      for (const route of routes) {
        if (route.coordinates.length < 2) continue;
        features.push(lineFeature(route.id, route.coordinates, {
          kind: "route",
          color: route.color,
          width: route.width,
          dashed: route.dashed ? 1 : 0,
        }));
      }
      source.setData({ type: "FeatureCollection", features });
    };
    if (map.isStyleLoaded() && map.getSource("access-lines")) publish();
    else map.once("load", publish);
  }, [graph, routes, showSlopes, showUncertain, maxGrade, fixedEdgeIds]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    markers.current.forEach((marker) => marker.remove());
    markers.current = [];
    if (showBarriers) {
      for (const report of reports) {
        if (report.status === "merged") continue;
        const button = document.createElement("button");
        button.type = "button";
        button.className = "pin";
        button.setAttribute("aria-label", `${BARRIER_LABELS[report.barrierType]}. Opens details.`);
        const cross = document.createElement("span");
        cross.className = "pin-x";
        cross.setAttribute("aria-hidden", "true");
        button.append(cross);
        button.addEventListener("click", (event) => {
          event.stopPropagation();
          selectRef.current?.(report.id);
        });
        markers.current.push(new maplibregl.Marker({ element: button }).setLngLat([report.lng, report.lat]).addTo(map));
      }
    }
    if (showRest && graph) {
      for (const poi of graph.pois) {
        if (poi.kind !== "bench") continue;
        const node = graph.nodes[poi.node];
        if (!node) continue;
        const button = document.createElement("button");
        button.type = "button";
        button.className = "pin pin-rest";
        button.setAttribute("aria-label", poi.name ? `Bench, ${poi.name}` : "Bench");
        button.textContent = "▭";
        markers.current.push(new maplibregl.Marker({ element: button }).setLngLat(node).addTo(map));
      }
    }
  }, [reports, showBarriers, showRest, graph]);

  return (
    <div className="map-shell" style={{ cursor: picking ? "crosshair" : "grab" }}>
      <div ref={holder} style={{ position: "absolute", inset: 0 }} />
      {overlay}
      <div className="dim-toggle" role="group" aria-label="Map dimension">
        <button type="button" aria-pressed={!is3d} onClick={() => onToggle3d?.(false)}>2D</button>
        <button type="button" aria-pressed={is3d} onClick={() => onToggle3d?.(true)}>3D</button>
      </div>
      <div className="map-controls">
        <button type="button" aria-label="Reset north" onClick={() => mapRef.current?.easeTo({ bearing: 0, pitch: is3d ? 55 : 0 })}>
          ⌂
        </button>
        <div className="map-zoom">
          <button type="button" aria-label="Zoom in" onClick={() => mapRef.current?.zoomIn()}>+</button>
          <button type="button" aria-label="Zoom out" onClick={() => mapRef.current?.zoomOut()}>−</button>
        </div>
      </div>
    </div>
  );
}
