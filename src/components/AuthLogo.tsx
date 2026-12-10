import Link from "next/link";
import { db } from "@/lib/db";

/** Logo on the signed-out pages. Tapping it goes to ChurchFlow's front door (your schedule, or sign-in). */
export async function AuthLogo() {
  const org = await db.organization.findFirst({ orderBy: { createdAt: "asc" }, select: { name: true, logoUrl: true } });
  return (
    <Link href="/" className="logo-link" aria-label="ChurchFlow home">
      <img className="logo" src={org?.logoUrl || "/brand/tkca-logo-full.png"} alt={org?.name ?? "The King's Court Atlanta"} />
    </Link>
  );
}
