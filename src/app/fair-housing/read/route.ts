import { z } from "zod";
import { MAX_REMARKS, readRemarks } from "@/lib/fair-housing-ai";
import { getCurrentMember } from "@/lib/session";

const body = z.object({ remarks: z.string().max(MAX_REMARKS) });

const answer = (status: number, content: object) => Response.json(content, { status, headers: { "Cache-Control": "private, no-store" } });

/**
 * Reads remarks for fair-housing wording while they are written, where the MLS
 * has an AI provider do that. A route and not a server action: a reading can
 * take seconds, and must not hold up a draft being saved or a photo being
 * added behind it; and one that is no longer wanted can be given up on.
 *
 * It answers with a reminder, with none, or by saying the built-in rules
 * should answer, which the page does by itself. Nothing is kept of what was
 * sent or said.
 */
export async function POST(request: Request) {
  // Server actions are refused to other sites by the framework. This is the same check.
  const from = request.headers.get("origin");
  const here = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  if (!from || !URL.canParse(from) || new URL(from).host !== here) return answer(403, { message: "Refused." });

  const actor = await getCurrentMember();
  const asked = body.safeParse(await request.json().catch(() => null));
  if (!asked.success) return answer(400, { message: "That could not be read." });
  const read = await readRemarks(actor, asked.data.remarks);
  return read ? answer(200, read) : answer(401, { message: "You are signed out." });
}
