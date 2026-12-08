"use client";

/** Submit button that asks for confirmation first (for deletes and other irreversible actions). */
export function ConfirmBtn({ children, message, kind = "danger sm", name, value }: { children: React.ReactNode; message: string; kind?: string; name?: string; value?: string }) {
  return (
    <button
      className={`btn ${kind}`}
      type="submit"
      name={name}
      value={value}
      onClick={(e) => { if (!window.confirm(message)) e.preventDefault(); }}
    >
      {children}
    </button>
  );
}
