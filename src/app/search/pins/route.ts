import type { NextRequest } from "next/server";
import { listFieldDefinitions } from "@/lib/field-definitions";
import { searchPins } from "@/lib/listings";
import { withOneSettingsVersion } from "@/lib/market-time";
import { criteriaFromParams, criteriaToFilters } from "@/lib/search-criteria";
import { getCurrentMember } from "@/lib/session";

/** Every place a search finds, for the map: [key, longitude, latitude, listing number, list price]. */
export async function GET(request: NextRequest) {
  const current = await getCurrentMember();
  if (!current) return new Response("Sign in first.", { status: 401 });
  const asked = request.nextUrl.searchParams;
  const params = Object.fromEntries([...new Set(asked.keys())].map((k) => [k, asked.getAll(k)]));
  const definitions = await listFieldDefinitions();
  const pins = await withOneSettingsVersion(() =>
    searchPins(criteriaToFilters(criteriaFromParams(params, definitions), current), { unanswered: asked.get("blank") === "1" ? definitions : undefined }),
  );
  return Response.json(pins.map((p) => [p.key, p.longitude, p.latitude, p.id, p.price]), { headers: { "Cache-Control": "private, no-store" } });
}
