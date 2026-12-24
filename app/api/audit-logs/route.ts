import { NextResponse } from "next/server";
import { getCurrentSession } from "@/src/auth/current-session";
import { AuditLogAccessError, listCommerceAuditLogs } from "@/src/audit/audit-log";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "no-store, max-age=0" };

export async function GET(request: Request) {
  try {
    const session = await getCurrentSession();
    if (!session) {
      return NextResponse.json({ error: "Authentification requise." }, { status: 401, headers: noStore });
    }
    const url = new URL(request.url);
    const rawPage = url.searchParams.get("page") ?? "1";
    const rawPageSize = url.searchParams.get("pageSize") ?? "25";
    const page = Number(rawPage);
    const pageSize = Number(rawPageSize);
    const search = url.searchParams.get("search")?.trim() ?? "";
    const action = url.searchParams.get("action")?.trim() ?? "";
    const entityType = url.searchParams.get("entityType")?.trim() ?? "";
    const rawFrom = url.searchParams.get("from");
    const rawTo = url.searchParams.get("to");
    if (!Number.isInteger(page) || !Number.isInteger(pageSize) || search.length > 100 ||
        action.length > 120 || entityType.length > 80) {
      return NextResponse.json({ error: "Filtres invalides." }, { status: 400, headers: noStore });
    }
    const from = rawFrom ? new Date(rawFrom) : undefined;
    const to = rawTo ? new Date(rawTo) : undefined;
    if ((from && Number.isNaN(from.getTime())) || (to && Number.isNaN(to.getTime()))) {
      return NextResponse.json({ error: "Dates invalides." }, { status: 400, headers: noStore });
    }
    const result = await listCommerceAuditLogs({
      userId: session.user.id,
      commerceId: session.commerce.id,
      membershipId: session.membership.id,
    }, {
      page,
      pageSize,
      search,
      action: action || undefined,
      entityType: entityType || undefined,
      from,
      to,
    });
    return NextResponse.json(result, { headers: noStore });
  } catch (error) {
    if (error instanceof AuditLogAccessError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.code === "FORBIDDEN" ? 403 : 400, headers: noStore },
      );
    }
    return NextResponse.json({ error: "Journal d’audit temporairement indisponible." }, { status: 503, headers: noStore });
  }
}
