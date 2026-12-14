import { db } from "@/core/db";

/** Tracked link: count the click against its publication, then redirect to the UTM-tagged destination. */
export async function GET(req: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const sql = db();
  const [p] = await sql<{ id: string; link_url: string; brand_id: string; platform: string }[]>`
    select p.id, p.link_url, p.brand_id, c.platform from publications p join channels c on c.id = p.channel_id where p.link_code = ${code}`;
  if (!p) return new Response("Not found", { status: 404 });
  await sql`insert into clicks (link_code, publication_id, referrer) values (${code}, ${p.id}, ${req.headers.get("referer")})`;
  const u = new URL(p.link_url);
  if (!u.searchParams.has("utm_source")) {
    u.searchParams.set("utm_source", p.platform);
    u.searchParams.set("utm_medium", "social");
    u.searchParams.set("utm_campaign", p.brand_id);
    u.searchParams.set("utm_content", p.id);
  }
  return Response.redirect(u.toString(), 302);
}
