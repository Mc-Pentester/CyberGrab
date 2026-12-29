import { notFound } from "next/navigation";
import { DiningQrError, resolveDiningTableQr } from "@/src/dining/table-qr";
import { PublicTableOrdering } from "@/app/components/public-table-ordering";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const metadata = { title: "Votre table — CyberGrab", robots: { index: false, follow: false } };

export default async function PublicDiningTablePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  let table: Awaited<ReturnType<typeof resolveDiningTableQr>>;
  try { table = await resolveDiningTableQr(token); }
  catch (error) { if (error instanceof DiningQrError && error.code !== "CONFIGURATION") notFound(); throw error; }
  return (
    <PublicTableOrdering qrToken={token} initial={table} />
  );
}
