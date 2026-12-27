import { SignedIn } from "@/components/passkey";
import { SignInForm } from "@/components/sign-in-form";
import { getCurrentMember } from "@/lib/session";
import { latestSignInSettings } from "@/lib/sign-in-settings";

/*
 * Before anything is drawn, the document is marked if this device has face or fingerprint sign-in set up
 * (which it remembers for itself: src/components/passkey.tsx), and the box is ticked as soon as it exists.
 * Without this the page draws "next time" and an empty box, and then changes in front of the member. It reads
 * one value this page's own code wrote, and writes nothing but that mark.
 */
const MARK_BEFORE_DRAWING =
  "try{if(localStorage.getItem('osmls-faster')==='yes'){document.documentElement.dataset.faster='yes';new MutationObserver(function(m,o){var b=document.querySelector('input[name=faster]');if(b){b.checked=true;o.disconnect()}}).observe(document.documentElement,{childList:true,subtree:true})}}catch(e){}";

export default async function SignInPage() {
  // Someone signed in already is sent on by the page itself, not from here (SignedIn says why).
  const signedIn = Boolean(await getCurrentMember());
  return (
    <div className="mx-auto mt-10 max-w-sm">
      <div className="card">
        <script dangerouslySetInnerHTML={{ __html: MARK_BEFORE_DRAWING }} />
        <h1 className="text-xl font-semibold">Sign in</h1>
        <p className="mt-1 text-sm text-muted">Accounts are issued by the MLS.</p>
        <SignInForm trustAllowed={(await latestSignInSettings()).trustedDevicesAllowed} />
        {signedIn && <SignedIn />}
      </div>
    </div>
  );
}
