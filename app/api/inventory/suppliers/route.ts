import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { getCurrentSession } from "@/src/auth/current-session";
import { hasPermission } from "@/src/auth/permissions";
import { prisma } from "@/src/server/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store, max-age=0" };

export async function GET() {
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: "Authentification requise." }, { status: 401, headers });
  if (!hasPermission(session.membership.role, "inventory.read")) return NextResponse.json({ error: "Permission insuffisante." }, { status: 403, headers });
  const suppliers = await prisma.supplier.findMany({ where: { commerceId: session.commerce.id }, orderBy: { name: "asc" } });
  return NextResponse.json({ suppliers }, { headers });
}

export async function POST(request: Request) {
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: "Authentification requise." }, { status: 401, headers });
  if (!hasPermission(session.membership.role, "inventory.adjust")) return NextResponse.json({ error: "Permission insuffisante." }, { status: 403, headers });
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Corps JSON invalide." }, { status: 400, headers }); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return NextResponse.json({ error: "Fournisseur invalide." }, { status: 400, headers });
  const value = body as Record<string, unknown>;
  const name = typeof value.name === "string" ? value.name.trim() : "";
  const contactName = typeof value.contactName === "string" ? value.contactName.trim() : null;
  const email = typeof value.email === "string" ? value.email.trim().toLowerCase() : null;
  const phone = typeof value.phone === "string" ? value.phone.trim() : null;
  const address = typeof value.address === "string" ? value.address.trim() : null;
  const notes = typeof value.notes === "string" ? value.notes.trim() : null;
  if (!name || name.length > 160 || (contactName && contactName.length > 120) || (email && (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) ||
      (phone && phone.length > 40) || (address && address.length > 500) || (notes && notes.length > 1000)) {
    return NextResponse.json({ error: "Les informations du fournisseur sont invalides." }, { status: 400, headers });
  }
  try {
    const supplier = await prisma.$transaction(async (tx) => {
      const created = await tx.supplier.create({ data: { id: randomUUID(), commerceId: session.commerce.id, name, contactName, email, phone, address, notes } });
      await tx.auditLog.create({ data: { commerceId: session.commerce.id, actorId: session.user.id, action: "inventory.supplier.create",
        entityType: "supplier", entityId: created.id, metadata: { name } } });
      return created;
    });
    return NextResponse.json({ supplier }, { status: 201, headers });
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "P2002") {
      return NextResponse.json({ error: "Un fournisseur porte déjà ce nom." }, { status: 409, headers });
    }
    return NextResponse.json({ error: "Création du fournisseur impossible." }, { status: 400, headers });
  }
}
