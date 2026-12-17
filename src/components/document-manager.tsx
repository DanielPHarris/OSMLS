"use client";

import { useState } from "react";
import { Done, Outcome, SaysWhatWent, useSayAround } from "./messages";
import { useKeptForm } from "./use-kept-form";
import {
  deleteDocument,
  replaceDocumentFile,
  saveDocumentDetails,
  uploadDocument,
  type FormState,
} from "@/app/actions";

export type ManagedDocument = {
  MediaKey: string;
  name: string;
  permission: string;
  type: string;
  size: string;
};

type Shared = { permissions: { value: string; label: string }[]; reason: string | null };

const NO_CODES =
  "Do not upload anything containing lockbox combinations or gate codes. OSMLS does not check files for them.";

const Reason = ({ reason }: { reason: string | null }) =>
  reason === null ? null : <input type="hidden" name="correctionReason" value={reason} />;

function PermissionSelect({ shared, defaultValue }: { shared: Shared; defaultValue: string }) {
  return (
    <label className="label">
      Who can see it
      <select name="permission" defaultValue={defaultValue} className="field">
        {shared.permissions.map((p) => (
          <option key={p.value} value={p.value}>
            {p.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function DocumentRow({ doc, shared }: { doc: ManagedDocument; shared: Shared }) {
  const say = useSayAround();
  const details = useKeptForm<FormState>(saveDocumentDetails.bind(null, doc.MediaKey));
  const replaced = useKeptForm<FormState>(replaceDocumentFile.bind(null, doc.MediaKey));
  const removed = useKeptForm<FormState>(async (previous, data) => {
    const answer = await deleteDocument(doc.MediaKey, previous, data);
    if (answer.ok) say?.(`${doc.name} was deleted.`);
    return answer;
  });
  return (
    <li>
      <fieldset className="rounded-md border border-line p-3">
        <legend className="px-1 text-sm font-semibold">{doc.name}</legend>
        <p className="text-sm text-muted">
          {doc.type}, {doc.size} ·{" "}
          <a href={`/documents/${doc.MediaKey}`} className="text-brand underline">
            Download
          </a>
        </p>
        <form {...details.form} key={`${doc.name}|${doc.permission}`} className="mt-2 flex flex-wrap items-end gap-3">
          <Reason reason={shared.reason} />
          <label className="label">
            Name
            <input name="name" defaultValue={doc.name} required maxLength={120} className="field" />
          </label>
          <PermissionSelect shared={shared} defaultValue={doc.permission} />
          <button className="btn-secondary" disabled={details.pending}>
            Save details
          </button>
        </form>
        <Outcome state={details.state} className="mt-2" />
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <form {...replaced.form} className="flex flex-wrap items-end gap-3">
            <Reason reason={shared.reason} />
            <label className="label">
              Replace the file
              <input name="file" type="file" accept="application/pdf,image/jpeg,image/png" required className="field" />
            </label>
            <button className="btn-secondary" disabled={replaced.pending}>
              Replace
            </button>
          </form>
          <form {...removed.form}>
            <Reason reason={shared.reason} />
            <button className="btn-secondary" disabled={removed.pending} aria-label={`Delete ${doc.name}`}>
              Delete
            </button>
          </form>
        </div>
        <Outcome state={replaced.state} className="mt-2" />
        {!removed.state.ok && <Outcome state={removed.state} className="mt-2" />}
      </fieldset>
    </li>
  );
}

function AddDocument({ listingKey, shared, defaultPermission, onAgain }: { listingKey: string; shared: Shared; defaultPermission: string; onAgain: () => void }) {
  const { state, form, pending } = useKeptForm<FormState>(uploadDocument.bind(null, listingKey));
  if (state.ok) return <Done message={state.message!} again="Add another document" onAgain={onAgain} />;
  return (
    <form {...form} className="flex flex-wrap items-end gap-3">
      <Reason reason={shared.reason} />
      <label className="label">
        New document name
        <input name="name" required maxLength={120} className="field" />
      </label>
      <PermissionSelect shared={shared} defaultValue={defaultPermission} />
      <label className="label">
        File
        <input name="file" type="file" accept="application/pdf,image/jpeg,image/png" required className="field" />
      </label>
      <button className="btn" disabled={pending}>
        {pending ? "Uploading…" : "Add document"}
      </button>
      <Outcome state={state} />
    </form>
  );
}

export function DocumentManager({
  listingKey,
  documents,
  permissions,
  defaultPermission,
  isStaffCorrection,
}: {
  listingKey: string;
  documents: ManagedDocument[];
  permissions: { value: string; label: string }[];
  defaultPermission: string;
  isStaffCorrection: boolean;
}) {
  const [round, setRound] = useState(0);
  const [reason, setReason] = useState("");
  const shared: Shared = { permissions, reason: isStaffCorrection ? reason : null };
  return (
    <section className="card" aria-labelledby="documents-heading">
      <h2 id="documents-heading" className="text-base font-semibold">
        Documents
      </h2>
      <p className="mt-1 text-sm text-muted">
        PDF, JPEG, or PNG, up to 15 MB each. Replacing or deleting a document destroys the old file; history keeps
        a record of it.
      </p>
      <p className="mt-1 text-sm font-medium text-amber-900">{NO_CODES}</p>
      {isStaffCorrection && (
        <label className="label mt-3">
          Reason for document correction<span className="text-red-700"> *</span>
          <input value={reason} onChange={(e) => setReason(e.target.value)} className="field" />
          <span className="mt-1 block text-xs font-normal text-muted">
            Needed before staff add, change, or delete a document.
          </span>
        </label>
      )}
      <SaysWhatWent className="mt-3">
        {documents.length === 0 ? (
          <p className="text-sm text-muted">No documents yet.</p>
        ) : (
          <ul className="space-y-3">
            {documents.map((doc) => (
              <DocumentRow key={doc.MediaKey} doc={doc} shared={shared} />
            ))}
          </ul>
        )}
      </SaysWhatWent>
      <div className="mt-4 border-t border-line pt-4">
        <AddDocument key={round} listingKey={listingKey} shared={shared} defaultPermission={defaultPermission} onAgain={() => setRound(round + 1)} />
      </div>
    </section>
  );
}
