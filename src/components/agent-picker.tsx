"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";

/*
 * Choosing one agent from a list that may be hundreds long. Type any part of a
 * name, a member ID or an office, and the list is narrowed to those; or open it
 * and read down it. It is the pattern a screen reader knows as a combo box
 * with a list: the keyboard stays in the box, the arrows move through the
 * list, Enter chooses, and Escape closes.
 *
 * It decides nothing about who may be chosen. It is given the agents who may
 * be, as a drop-down would be, and the server checks whoever is sent.
 *
 * The list is narrowed in the browser, which is enough for hundreds. Past
 * SHOWN at once it says how many more there are, and to keep typing.
 */

export type PickedFrom = { key: string; name: string; memberId: string; office: string };

type Props = {
  agents: readonly PickedFrom[];
  /** Whose key is chosen, or "" for nobody. */
  value: string;
  onChange: (key: string) => void;
  /** Read out as the box's name, where no label is around it. */
  label?: string;
  placeholder?: string;
  /** Sent with the form around it, as a drop-down's choice would be. */
  name?: string;
  /** The form around it is not sent until somebody is chosen. */
  required?: boolean;
  className?: string;
};

const SHOWN = 50;
const said = (a: PickedFrom) => `${a.name} (${a.memberId}), ${a.office}`;
const plain = (text: string) => text.toLowerCase().replace(/\s+/g, " ").trim();

export function AgentPicker({ agents, value, onChange, label, placeholder = "Type a name, member ID or office", name, required, className = "" }: Props) {
  const id = useId();
  const box = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState<string | null>(null);
  const [at, setAt] = useState(0);
  const picked = agents.find((a) => a.key === value);
  const text = typed ?? (picked ? said(picked) : "");

  const matching = useMemo(() => {
    // Every word typed must be somewhere in the name, the member ID or the office, in any order.
    const words = plain(typed ?? "").split(" ").filter(Boolean);
    return words.length === 0 ? agents : agents.filter((a) => words.every((w) => plain(said(a)).includes(w)));
  }, [agents, typed]);
  const shown = matching.slice(0, SHOWN);
  const on = Math.min(at, Math.max(shown.length - 1, 0));

  // A form is not sent with a name typed and nobody chosen.
  useEffect(() => {
    box.current?.setCustomValidity(required && !picked ? "Choose an agent from the list." : "");
  }, [required, picked]);
  useEffect(() => {
    if (open) list.current?.children[on]?.scrollIntoView?.({ block: "nearest" });
  }, [open, on]);

  const choose = (a: PickedFrom) => {
    onChange(a.key);
    setTyped(null);
    setOpen(false);
  };
  const close = () => {
    setOpen(false);
    // What was typed and not chosen is not left looking like a choice.
    setTyped(null);
  };
  const keyed = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) return setOpen(true);
      if (shown.length > 0) setAt((on + (e.key === "ArrowDown" ? 1 : shown.length - 1)) % shown.length);
    } else if (e.key === "Home" && open) {
      e.preventDefault();
      setAt(0);
    } else if (e.key === "End" && open) {
      e.preventDefault();
      setAt(shown.length - 1);
    } else if (e.key === "Enter" && open) {
      // Enter chooses from the list. It does not send the form while the list is open.
      e.preventDefault();
      if (shown[on]) choose(shown[on]);
    } else if (e.key === "Escape" && open) {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  };

  return (
    <div className={`relative ${className}`} onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && close()}>
      {name && <input type="hidden" name={name} value={value} />}
      <input
        ref={box}
        type="text"
        role="combobox"
        aria-label={label}
        aria-expanded={open}
        aria-controls={`${id}-list`}
        aria-autocomplete="list"
        aria-activedescendant={open && shown[on] ? `${id}-${shown[on].key}` : undefined}
        autoComplete="off"
        spellCheck={false}
        placeholder={placeholder}
        className="field !mt-0 w-full"
        value={text}
        onChange={(e) => {
          setTyped(e.target.value);
          setAt(0);
          setOpen(true);
          // Typing over a choice takes it back: nobody is chosen until one is picked again.
          if (value) onChange("");
        }}
        onClick={() => setOpen(true)}
        onKeyDown={keyed}
      />
      {open && (
        <ul ref={list} id={`${id}-list`} role="listbox" aria-label={label ?? "Agents"} className="absolute left-0 z-20 mt-1 max-h-72 w-full overflow-y-auto sm:min-w-72 rounded-md border border-line bg-white py-1 text-sm shadow-lg">
          {shown.map((a, i) => (
            <li
              key={a.key}
              id={`${id}-${a.key}`}
              role="option"
              aria-selected={i === on}
              className={`cursor-pointer px-3 py-2 ${i === on ? "bg-slate-100" : ""}`}
              // Before the box loses the keyboard, which would close the list under the pointer.
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => choose(a)}
              onPointerMove={() => setAt(i)}
            >
              <span className="font-medium">{a.name}</span> <span className="text-muted">({a.memberId})</span>
              <span className="block text-xs text-muted">{a.office}</span>
            </li>
          ))}
          {shown.length === 0 && <li className="px-3 py-2 text-muted">No agent matches that.</li>}
          {matching.length > shown.length && <li className="px-3 py-2 text-xs text-muted">{matching.length - shown.length} more. Keep typing to narrow the list.</li>}
        </ul>
      )}
      <span role="status" className="sr-only">
        {open ? (shown.length === 0 ? "No agent matches that." : `${matching.length} ${matching.length === 1 ? "agent" : "agents"}.`) : ""}
      </span>
    </div>
  );
}

/** The same inside a form that is sent as it stands, where a drop-down with a name would be: it keeps the choice itself. */
export function AgentChoice(props: Omit<Props, "value" | "onChange"> & { name: string }) {
  const [value, setValue] = useState("");
  return <AgentPicker {...props} value={value} onChange={setValue} />;
}
