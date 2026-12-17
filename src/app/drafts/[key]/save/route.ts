import { z } from "zod";
import { DraftNotFound, DraftPublished, saveDraft } from "@/lib/drafts";
import { ListingError } from "@/lib/listings";
import { getCurrentMember } from "@/lib/session";

const body = z.object({
  started: z.boolean(),
  changes: z.record(z.string(), z.object({ was: z.array(z.string()).max(1000), now: z.string() })),
});

const answer = (status: number, content: object) => Response.json(content, { status, headers: { "Cache-Control": "private, no-store" } });

/**
 * Saves a draft's answers as they are typed. A route and not a server action:
 * a page that is being closed can still send to it, a save can be given up on
 * when the connection is lost, and it does not wait behind photos being added.
 */
export async function POST(request: Request, { params }: { params: Promise<{ key: string }> }) {
  // Server actions are refused to other sites by the framework. This is the same check.
  const from = request.headers.get("origin");
  const here = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  if (!from || !URL.canParse(from) || new URL(from).host !== here) return answer(403, { message: "Refused." });

  const actor = await getCurrentMember();
  if (!actor) return answer(401, { message: "You are signed out." });
  const asked = body.safeParse(await request.json().catch(() => null));
  if (!asked.success) return answer(400, { message: "That could not be read." });
  try {
    return answer(200, await saveDraft(actor, (await params).key, asked.data.changes, asked.data.started));
  } catch (err) {
    if (err instanceof DraftNotFound) return answer(404, { message: err.message });
    if (err instanceof DraftPublished) return answer(409, { message: err.message, listingKey: err.listingKey });
    if (err instanceof ListingError) return answer(400, { message: err.message });
    throw err;
  }
}
