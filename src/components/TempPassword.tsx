"use client";
import { useState } from "react";

const words = ["Serve", "Crown", "Light", "Court", "Grace", "Psalm", "Sound", "Stage"];

/** Admin types a temporary password or generates a readable one, sees it, then saves. */
export function TempPassword() {
  const [pw, setPw] = useState("");
  const gen = () => {
    const a = new Uint32Array(2); crypto.getRandomValues(a);
    setPw(`${words[a[0] % words.length]}-${1000 + (a[1] % 9000)}-kc`);
  };
  return (
    <div className="row" style={{ flexWrap: "nowrap" }}>
      <input name="password" value={pw} onChange={(e) => setPw(e.target.value)} minLength={8} required placeholder="At least 8 characters" autoComplete="off" />
      <button type="button" className="btn secondary" onClick={gen}>Generate</button>
    </div>
  );
}
