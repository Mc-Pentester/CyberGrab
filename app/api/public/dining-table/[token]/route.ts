import { NextResponse } from "next/server";
import { DiningQrError, resolveDiningTableQr } from "@/src/dining/table-qr";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(_request: Request, context: { params: Promise<{ token: string }> }) {
  try {
    const { token } = await context.params;
    const table = await resolveDiningTableQr(token);
    return NextResponse.json(table, { headers: { "Cache-Control": "no-store, max-age=0" } });
  } catch (error) {
    if (error instanceof DiningQrError) return NextResponse.json({ error: error.message }, { status: error.code === "CONFIGURATION" ? 503 : error.code === "NOT_FOUND" ? 404 : 400, headers: { "Cache-Control": "no-store, max-age=0" } });
    return NextResponse.json({ error: "Identification de la table indisponible." }, { status: 503, headers: { "Cache-Control": "no-store, max-age=0" } });
  }
}
