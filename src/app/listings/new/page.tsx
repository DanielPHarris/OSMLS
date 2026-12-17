import { redirect } from "next/navigation";

/** Where new listings were entered before drafts, kept for old bookmarks. */
export default function NewListingPage() {
  redirect("/drafts/new");
}
