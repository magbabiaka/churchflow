"use client";
import { useState } from "react";

export function CopyLink({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="row" style={{ flexWrap: "nowrap" }}>
      <input readOnly value={url} onFocus={(e) => e.currentTarget.select()} style={{ fontFamily: "ui-monospace, Menlo, monospace", fontSize: 13 }} />
      <button type="button" className="btn" onClick={async () => { await navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 1800); }}>
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}
