import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentSession } from "@/src/auth/current-session";
import { hasPermission } from "@/src/auth/permissions";
import { listCommerceOrders, OrderError } from "@/src/orders/orders";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const statusLabels: Record<string, string> = {
  DRAFT: "Brouillon", CONFIRMED: "Confirmée", IN_PREPARATION: "En préparation",
  READY: "Prête", COMPLETED: "Terminée", CANCELLED: "Annulée",
};
const fulfillmentLabels: Record<string, string> = {
  COUNTER: "Comptoir", PICKUP: "À emporter", DELIVERY: "Livraison", DINE_IN: "Sur place", SERVICE: "Prestation",
};

export default async function OrdersPage() {
  const session = await getCurrentSession();
  if (!session) redirect("/connexion");
  if (!hasPermission(session.membership.role, "orders.read")) redirect("/espace");
  let orders;
  try {
    orders = await listCommerceOrders({ userId: session.user.id, commerceId: session.commerce.id, membershipId: session.membership.id });
  } catch (error) {
    if (error instanceof OrderError && error.code === "FORBIDDEN") redirect("/espace");
    throw error;
  }

  return (
    <main className="workspace-page">
      <header className="workspace-header">
        <Link className="brand" href="/espace">Cyber<span>Grab</span></Link>
        <nav className="workspace-header__actions" aria-label="Navigation de l’espace">
          <Link className="button button--secondary" href="/espace">Tableau de bord</Link>
          <Link className="button button--secondary" href="/espace/catalogue">Catalogue</Link>
        </nav>
      </header>
      <section className="workspace-card" aria-labelledby="orders-title">
        <p className="eyebrow">Activité commerciale</p>
        <h1 id="orders-title">Commandes</h1>
        <p className="workspace-card__welcome">Consultez les commandes de votre commerce et leur état de traitement.</p>
        {orders.length === 0 ? (
          <p className="workspace-card__notice">Aucune commande pour le moment. Les commandes apparaîtront ici dès leur création.</p>
        ) : (
          <div className="orders-list">
            {orders.map((order) => (
              <article className="orders-list__item" key={order.id}>
                <div>
                  <h2>{order.orderNumber}</h2>
                  <p>{fulfillmentLabels[order.fulfillmentType]} · {order.lines.length} article(s)</p>
                  <p>{new Date(order.createdAt).toLocaleString("fr-FR")}</p>
                </div>
                <div className="orders-list__summary">
                  <strong>{new Intl.NumberFormat("fr-FR", { style: "currency", currency: order.currencyCode }).format(Number(order.total))}</strong>
                  <span>{statusLabels[order.status]}</span>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    </main>
  );
}
