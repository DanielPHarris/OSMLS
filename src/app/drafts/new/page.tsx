import { randomUUID } from "node:crypto";
import { redirect } from "next/navigation";
import { requireMember } from "@/lib/session";

/** Gives a new draft its address. Nothing is stored until there is something in it. */
export default async function NewDraftPage() {
  const current = await requireMember();
  if (current.OsmlsRole !== "agent") redirect("/search");
  redirect(`/drafts/${randomUUID()}?new=1`);
}
