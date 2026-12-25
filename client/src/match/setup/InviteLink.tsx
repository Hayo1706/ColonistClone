import { useEffect, useRef, useState } from "react";

export function InviteLink({ url }: { url: string }) {
  const field = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState<"copied" | "selected">();
  useEffect(() => {
    if (!status) return;
    const timer = setTimeout(() => setStatus(undefined), 2000);
    return () => clearTimeout(timer);
  }, [status]);

  function copy() {
    field.current?.select();
    // Browsers only allow copying on secure pages. Elsewhere the link is left selected to copy by hand.
    if (!navigator.clipboard) {
      setStatus("selected");
      return;
    }
    navigator.clipboard.writeText(url).then(() => setStatus("copied"), () => setStatus("selected"));
  }

  return (
    <div className="invite-link">
      <input ref={field} readOnly value={url} aria-label="Invite link" onFocus={(event) => event.currentTarget.select()} />
      <button type="button" onClick={copy}>
        <span role="status">{status === "copied" ? "Copied" : status === "selected" ? "Press copy" : "Copy invite"}</span>
      </button>
    </div>
  );
}
