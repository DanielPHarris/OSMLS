"use client";

import "maplibre-gl/dist/maplibre-gl.css";
import type { GeoJSONSource, Map as MapLibreMap, Marker, Popup } from "maplibre-gl";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { MapBounds } from "@/lib/listings";
import type { MapConfig } from "@/lib/map-config";
import { useMap, type MapLibre } from "./use-map";

/** [key, longitude, latitude, listing number, list price], as src/app/search/pins sends them. */
type Pin = [key: string, longitude: number, latitude: number, id: string, price: number];
type Props = {
  config: MapConfig;
  /** What the map shows: the search, as the page's address asks it. */
  query: string;
  /** What else the page's address holds, kept when the area changes. */
  keep: string;
  activeBounds: MapBounds | null;
};

const SOURCE = "listings";
/** Pins near each other are grouped up to here, and the map zooms no further, so pins on one spot stay a group that can be opened. */
const GROUPED_TO = 17;
const price = (n: number) => `$${n.toLocaleString("en-US")}`;

// Everything below is built with textContent, so listing text is never treated as HTML.
function element(tag: string, className: string, text?: string): HTMLElement {
  const e = document.createElement(tag);
  e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}
function listingLink([key, , , id]: Pin, text = id): HTMLElement {
  const link = element("a", "font-semibold text-brand underline", text) as HTMLAnchorElement;
  link.href = `/listings/${key}`;
  return link;
}

/**
 * Keeps a button on the map for every pin and group in view. Buttons, so that
 * each can be reached and opened from the keyboard; only those in view, so that
 * thousands of listings are no heavier than a few.
 */
function showPins(map: MapLibreMap, lib: MapLibre, pins: Pin[]): () => void {
  let popup: Popup | null = null;
  let stopped = false;
  const open = (at: [number, number], content: HTMLElement) => {
    popup?.remove();
    popup = new lib.Popup({ offset: 14, maxWidth: "260px" }).setLngLat(at).setDOMContent(content).addTo(map);
  };
  const button = (className: string, label: string, opened: () => void) => {
    const b = element("button", className) as HTMLButtonElement;
    b.type = "button";
    b.setAttribute("aria-label", label);
    b.addEventListener("click", (event) => {
      event.stopPropagation();
      opened();
    });
    return b;
  };

  const pinButton = (pin: Pin) => {
    const [key, longitude, latitude, id, amount] = pin;
    const b = button("osmls-pin", `${id}, ${price(amount)}`, async () => {
      const box = element("div", "text-sm");
      const more = element("div", "", "…");
      box.append(listingLink(pin), more);
      open([longitude, latitude], box);
      const response = await fetch(`/search/pins/${key}`).catch(() => null);
      if (!response?.ok) return more.replaceChildren(price(amount));
      const { address, facts } = (await response.json()) as { address: string; facts: string };
      more.replaceChildren(element("div", "", address), element("div", "font-medium", facts));
    });
    const row = () => document.querySelector(`[data-result="${key}"]`);
    b.dataset.pin = key;
    b.addEventListener("mouseenter", () => row()?.classList.add("osmls-hot"));
    b.addEventListener("mouseleave", () => row()?.classList.remove("osmls-hot"));
    return b;
  };
  const groupButton = (group: number, size: number, at: [number, number]) => {
    const b = button("osmls-group", `${size.toLocaleString("en-US")} listings here`, async () => {
      const source = map.getSource<GeoJSONSource>(SOURCE);
      const zoom = await source?.getClusterExpansionZoom(group).catch(() => null);
      if (!source || zoom == null || stopped) return;
      if (zoom <= GROUPED_TO) return void map.easeTo({ center: at, zoom });
      // On the same spot, as in one building: zooming would never part them.
      const leaves = await source.getClusterLeaves(group, 25, 0).catch(() => []);
      // The search may have changed while the map was answering.
      if (stopped) return;
      const box = element("div", "max-h-48 space-y-1 overflow-auto text-sm");
      for (const leaf of leaves) {
        const pin = pins[(leaf.properties as { i: number }).i];
        const line = element("div", "");
        line.append(listingLink(pin), ` ${price(pin[4])}`);
        box.append(line);
      }
      if (size > leaves.length) box.append(element("div", "", `and ${size - leaves.length} more in the list`));
      open(at, box);
    });
    b.textContent = size.toLocaleString("en-US");
    return b;
  };

  const data = {
    type: "FeatureCollection" as const,
    features: pins.map(([, longitude, latitude], i) => ({ type: "Feature" as const, properties: { i }, geometry: { type: "Point" as const, coordinates: [longitude, latitude] } })),
  };
  map.addSource(SOURCE, { type: "geojson", data, cluster: true, clusterRadius: 40, clusterMaxZoom: GROUPED_TO, maxzoom: GROUPED_TO + 1 });
  // The map reads a source only where a layer uses it. This one is not seen: the buttons are.
  map.addLayer({ id: SOURCE, type: "circle", source: SOURCE, paint: { "circle-opacity": 0, "circle-radius": 1 } });

  const shown = new Map<string, Marker>();
  const draw = () => {
    if (!map.getSource(SOURCE) || !map.isSourceLoaded(SOURCE)) return;
    const wanted = new Set<string>();
    const view = map.getBounds();
    for (const feature of map.querySourceFeatures(SOURCE)) {
      const p = feature.properties as { i?: number; cluster_id?: number; point_count?: number };
      const name = p.cluster_id !== undefined ? `group ${p.cluster_id}` : `pin ${p.i}`;
      // The same one comes once for each tile it touches.
      if (wanted.has(name)) continue;
      const pin = p.i === undefined ? undefined : pins[p.i];
      const at: [number, number] = pin ? [pin[1], pin[2]] : ((feature.geometry as unknown as { coordinates: [number, number] }).coordinates);
      // Tiles reach past the edge of the map. A button there could be reached by keyboard and never seen.
      if (!view.contains(at)) continue;
      wanted.add(name);
      if (shown.has(name)) continue;
      const b = pin ? pinButton(pin) : groupButton(p.cluster_id!, p.point_count!, at);
      shown.set(name, new lib.Marker({ element: b }).setLngLat(at).addTo(map));
    }
    for (const [name, marker] of shown)
      if (!wanted.has(name)) {
        marker.remove();
        shown.delete(name);
      }
  };
  map.on("render", draw);

  // A listing pointed at in the list stands out on the map, where it has a pin of its own.
  const point = (event: Event) => {
    const key = (event.target as Element | null)?.closest?.("[data-result]")?.getAttribute("data-result");
    document.querySelectorAll(".osmls-pin.osmls-hot").forEach((e) => e.classList.remove("osmls-hot"));
    if (key) document.querySelector(`[data-pin="${CSS.escape(key)}"]`)?.classList.add("osmls-hot");
  };
  document.addEventListener("mouseover", point);

  return () => {
    stopped = true;
    document.removeEventListener("mouseover", point);
    map.off("render", draw);
    popup?.remove();
    for (const marker of shown.values()) marker.remove();
    // Already gone if the map itself was removed first.
    try {
      map.removeLayer(SOURCE);
      map.removeSource(SOURCE);
    } catch {}
  };
}

function OpenMap({ config, query, keep, activeBounds }: Props) {
  const router = useRouter();
  const { container, status, map, lib } = useMap(config, config.defaultView, { scrollPast: true, maxZoom: GROUPED_TO + 0.9 });
  const [found, setFound] = useState<{ query: string; pins: Pin[] } | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const stop = new AbortController();
    fetch(`/search/pins?${query}`, { signal: stop.signal })
      .then(async (r) => {
        if (!r.ok) throw new Error(String(r.status));
        setFound({ query, pins: (await r.json()) as Pin[] });
      })
      .catch(() => {
        if (!stop.signal.aborted) setFailed(true);
      });
    // Nothing is kept for later: coming back to this search asks again, and shows only what that answer says.
    return () => {
      stop.abort();
      setFound(null);
      setFailed(false);
    };
  }, [query]);

  // Pins are only ever those of the search on the page. Until its own arrive, or if
  // they never do, the map is empty: an earlier search's pins would look like matches.
  const current = found?.query === query ? found : null;
  useEffect(() => (map && lib && current ? showPins(map, lib, current.pins) : undefined), [map, lib, current]);

  // Show the searched area if there is one; otherwise frame everything found.
  const area = activeBounds ? Object.values(activeBounds).join(",") : "";
  useEffect(() => {
    if (!map || !lib || !current) return;
    const frame = () => {
      const [west, south, east, north] = area.split(",").map(Number);
      if (area) map.fitBounds([[west, south], [east, north]], { padding: 0, animate: false });
      else if (current.pins.length > 0) {
        const box = new lib.LngLatBounds();
        for (const [, longitude, latitude] of current.pins) box.extend([longitude, latitude]);
        map.fitBounds(box, { padding: 48, maxZoom: 14, animate: false });
      }
    };
    if (map.getContainer().clientWidth > 0) return frame();
    // Not on show, so it has no size to frame in. Wait until it is.
    map.once("resize", frame);
    return () => void map.off("resize", frame);
  }, [map, lib, current, area]);

  const withArea = (bounds: string | null) => {
    const params = new URLSearchParams(keep);
    params.delete("bounds");
    if (bounds) params.set("bounds", bounds);
    return `/search?${params}`;
  };
  const searchThisArea = () => {
    if (!map) return;
    const b = map.getBounds();
    const bounds = [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]
      .map((n, i) => Math.max(i % 2 ? -90 : -180, Math.min(i % 2 ? 90 : 180, n)).toFixed(5))
      .join(",");
    router.push(withArea(bounds), { scroll: false });
  };

  if (status === "unavailable")
    return (
      <p role="status" className="card text-sm text-muted">
        The map is unavailable right now. The search and the list still work.
      </p>
    );
  return (
    <section className="overflow-hidden rounded-lg border border-line bg-white" aria-label="Map of results">
      <div className="flex flex-wrap items-center gap-2 border-b border-line p-2">
        <button type="button" className="btn-secondary !py-1.5" onClick={searchThisArea} disabled={status !== "ready"}>
          Search this area
        </button>
        {activeBounds && (
          <Link href={withArea(null)} scroll={false} className="btn-secondary !py-1.5">
            Clear area
          </Link>
        )}
        {!current && !failed && <p className="text-sm text-muted">Placing the listings…</p>}
        {failed && (
          <p role="alert" className="text-sm text-red-700">
            The listings could not be put on the map. Reload the page to try again.
          </p>
        )}
      </div>
      <div
        ref={container}
        data-testid="search-map"
        data-map-status={status}
        data-pins={current?.pins.length}
        className="h-[min(36rem,65vh)] w-full"
      />
    </section>
  );
}

/** The map, made the first time there is somewhere to show it: on a phone, not until it is asked for. */
export function SearchMap(props: Props) {
  const place = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const watch = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width > 0) setShown(true);
    });
    watch.observe(place.current!);
    return () => watch.disconnect();
  }, []);
  return <div ref={place}>{shown && <OpenMap {...props} />}</div>;
}
