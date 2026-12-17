import { DEFAULT_MAP_STYLE_URL, DEFAULT_MAP_VIEW } from "./rules/local";

export type MapConfig = { styleUrl: string; defaultView: typeof DEFAULT_MAP_VIEW };

/** "latitude, longitude, zoom", as an operator writes it. Anything else is not used. */
export function mapView(text: string | undefined): MapConfig["defaultView"] | null {
  const parts = (text ?? "").split(",").map((p) => (p.trim() === "" ? NaN : Number(p)));
  if (parts.length !== 3 || !parts.every(Number.isFinite)) return null;
  const [latitude, longitude, zoom] = parts;
  return Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180 && zoom >= 0 && zoom <= 22 ? { latitude, longitude, zoom } : null;
}

/**
 * Read on the server for each request and handed to the map components, so the
 * map source can be changed without rebuilding the application.
 */
export function getMapConfig(): MapConfig {
  return {
    styleUrl: process.env.MAP_STYLE_URL?.trim() || DEFAULT_MAP_STYLE_URL,
    defaultView: mapView(process.env.MAP_DEFAULT_VIEW) ?? DEFAULT_MAP_VIEW,
  };
}
