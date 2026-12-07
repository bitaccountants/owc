// Streams one archived attachment version to a signed-in admin.
// The archive token stays on the server; the browser only ever sees this URL.
import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { getAdmin } from "@/lib/admin";
import { fetchStoredFile } from "@/lib/attachments";

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!(await getAdmin())) {
    return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
  }
  const id = Number((await params).id);
  if (!Number.isInteger(id)) return NextResponse.json({ message: "Not found" }, { status: 404 });

  const version = await prisma.attachmentVersion.findUnique({ where: { id }, include: { item: true } });
  if (!version) return NextResponse.json({ message: "Not found" }, { status: 404 });
  if (!version.storage_ref) {
    return NextResponse.json({ message: "This file is not archived", source_url: version.item.source_url }, { status: 409 });
  }

  let upstream: Response;
  try {
    upstream = await fetchStoredFile(version.storage_ref, request.headers.get("range"));
  } catch (error) {
    return NextResponse.json({ message: error instanceof Error ? error.message : "Archive error" }, { status: 502 });
  }
  if (!upstream.ok || !upstream.body) {
    return NextResponse.json({ message: `Archive answered HTTP ${upstream.status}` }, { status: 502 });
  }

  const download = request.nextUrl.searchParams.has("download");
  const name = version.item.name.replace(/[^\w.\- ]/g, "_");
  const headers = new Headers({
    "Content-Type": version.media_type ?? "application/octet-stream",
    "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${name}"`,
    "Cache-Control": "private, max-age=3600",
    "Accept-Ranges": "bytes",
    "X-Content-Type-Options": "nosniff",
  });
  for (const header of ["content-length", "content-range"]) {
    const value = upstream.headers.get(header);
    if (value) headers.set(header, value);
  }
  return new NextResponse(upstream.body, { status: upstream.status, headers });
}
