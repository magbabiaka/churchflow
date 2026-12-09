import { db } from "@/lib/db";
import { getUser } from "@/lib/auth";

// Profile photos are only visible to signed-in members of the same church.
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const u = await getUser();
  if (!u) return new Response("Not signed in", { status: 401 });
  const { id } = await params;
  const photo = await db.personPhoto.findFirst({ where: { personId: id, person: { organizationId: u.organizationId } } });
  if (!photo) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(photo.data), {
    headers: {
      "Content-Type": photo.mime,
      // The URL carries a version number, so a changed photo gets a new URL.
      "Cache-Control": "private, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
