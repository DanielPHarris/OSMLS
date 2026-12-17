import { readFile } from "node:fs/promises";
import path from "node:path";
import { getDraftPhoto } from "@/lib/drafts";
import { mediaDir } from "@/lib/listings";
import { getCurrentMember } from "@/lib/session";

// A draft's photo, for the agent whose draft it is. Anyone else is told it does not exist, and no browser keeps a copy.
export async function GET(_request: Request, { params }: { params: Promise<{ key: string }> }) {
  const current = await getCurrentMember();
  if (!current) return new Response("Sign in required", { status: 401 });
  const photo = await getDraftPhoto(current, (await params).key);
  const bytes = photo && (await readFile(path.join(mediaDir(), path.basename(photo.OsmlsStoragePath))).catch(() => null));
  if (!bytes) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(bytes), {
    headers: { "Content-Type": photo.MediaType, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
  });
}
