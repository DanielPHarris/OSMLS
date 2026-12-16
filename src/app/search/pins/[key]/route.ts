import { formatMoney } from "@/lib/format";
import { getListing } from "@/lib/listings";
import { getCurrentMember } from "@/lib/session";

/** What the map says about one listing when its pin is opened. */
export async function GET(_request: Request, { params }: { params: Promise<{ key: string }> }) {
  const current = await getCurrentMember();
  if (!current) return new Response("Sign in first.", { status: 401 });
  const found = await getListing((await params).key, current);
  if (!found) return new Response("Not found", { status: 404 });
  const { ListingId, UnparsedAddress, ListPrice, StandardStatus } = found.listing;
  return Response.json({ id: ListingId, address: UnparsedAddress, facts: `${formatMoney(ListPrice)} · ${StandardStatus}` }, { headers: { "Cache-Control": "private, no-store" } });
}
