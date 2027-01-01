"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";

type Product = { id: string; name: string; sku: string | null; kind: "GOODS" | "SERVICE"; unit: string; trackInventory: boolean; status: "ACTIVE" | "ARCHIVED" };
type Ingredient = { productId: string; name: string; quantity: string; unit: string };
type Recipe = { id: string; productId: string; productName: string; name: string; isActive: boolean; ingredients: Ingredient[] };
type RecipeLine = { productId: string; quantity: string };

export function RecipeManagement({ canEdit }: { canEdit: boolean }) {
  const [products, setProducts] = useState<Product[]>([]);
  const [recipes, setRecipes] = useState<Recipe[]>([]);
  const [productId, setProductId] = useState("");
  const [name, setName] = useState("");
  const [lines, setLines] = useState<RecipeLine[]>([{ productId: "", quantity: "1" }]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const tracked = useMemo(() => products.filter(p => p.status === "ACTIVE" && p.kind === "GOODS" && p.trackInventory), [products]);
  const sold = useMemo(() => products.filter(p => p.status === "ACTIVE"), [products]);
  const refresh = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const [recipeResponse, productResponse] = await Promise.all([
        fetch("/api/inventory/recipes", { credentials: "same-origin", cache: "no-store" }),
        fetch("/api/products", { credentials: "same-origin", cache: "no-store" }),
      ]);
      const recipeBody = await recipeResponse.json() as { recipes?: Recipe[]; error?: string };
      const productBody = await productResponse.json() as { products?: Product[]; error?: string };
      if (!recipeResponse.ok) throw new Error(recipeBody.error ?? "Chargement des recettes impossible.");
      if (!productResponse.ok) throw new Error(productBody.error ?? "Chargement du catalogue impossible.");
      setRecipes(recipeBody.recipes ?? []); setProducts(productBody.products ?? []);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Chargement impossible."); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  function edit(recipe: Recipe) {
    setProductId(recipe.productId); setName(recipe.name);
    setLines(recipe.ingredients.map(line => ({ productId: line.productId, quantity: line.quantity })));
    setMessage(""); setError("");
  }
  function reset() { setProductId(""); setName(""); setLines([{ productId: "", quantity: "1" }]); }
  function updateLine(index: number, patch: Partial<RecipeLine>) {
    setLines(current => current.map((line, i) => i === index ? { ...line, ...patch } : line));
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!canEdit || saving) return;
    setSaving(true); setError(""); setMessage("");
    try {
      const ingredients = lines.map(line => {
        const product = tracked.find(item => item.id === line.productId);
        return { productId: line.productId, quantity: line.quantity, unit: product?.unit ?? "" };
      });
      const response = await fetch("/api/inventory/recipes", { method: "PUT", credentials: "same-origin", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ productId, name, ingredients }) });
      const body = await response.json() as { error?: string };
      if (!response.ok) throw new Error(body.error ?? "Enregistrement de la recette impossible.");
      await refresh(); setMessage("Recette enregistrée."); reset();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Enregistrement impossible."); }
    finally { setSaving(false); }
  }
  return <section className="workspace-card inventory-panel recipe-management">
    <header className="recipe-heading"><div><p className="eyebrow">Production & cuisine</p><h2>Fiches recettes</h2><p>Définissez les ingrédients consommés pour chaque plat ou produit vendu. Les quantités sont exprimées dans l&apos;unité de stock de chaque ingrédient.</p></div>
      <button className="button button--secondary" type="button" onClick={() => void refresh()} disabled={loading}>Actualiser</button></header>
    {error ? <p role="alert" className="form-error">{error}</p> : null}
    {message ? <p role="status" className="form-success">{message}</p> : null}
    {canEdit ? <form className="inventory-form" onSubmit={save}>
      <h3>{productId && recipes.some(r => r.productId === productId) ? "Modifier une recette" : "Créer une recette"}</h3>
      <label>Produit vendu<select required value={productId} onChange={event => setProductId(event.target.value)}><option value="">Sélectionner le plat ou produit</option>
        {sold.map(product => <option key={product.id} value={product.id}>{product.name}</option>)}</select></label>
      <label>Nom de la recette<input required maxLength={160} value={name} onChange={event => setName(event.target.value)} placeholder="Ex. : Burger maison"/></label>
      <div className="recipe-lines"><div className="recipe-lines__heading"><strong>Ingrédients</strong><button className="button button--quiet" type="button" onClick={() => setLines(current => [...current, { productId: "", quantity: "1" }])}>+ Ajouter un ingrédient</button></div>
        {lines.map((line, index) => {
          const selected = tracked.find(item => item.id === line.productId);
          return <div className="recipe-line" key={index}>
            <label>Ingrédient<select required value={line.productId} onChange={event => updateLine(index, { productId: event.target.value })}><option value="">Choisir</option>
              {tracked.map(product => <option key={product.id} value={product.id}>{product.name} · {product.unit}</option>)}</select></label>
            <label>Quantité par plat<input required inputMode="decimal" pattern="[0-9]+([.][0-9]{1,3})?" value={line.quantity} onChange={event => updateLine(index, { quantity: event.target.value })}/></label>
            <span className="recipe-line__unit">{selected?.unit ?? "Unité"}</span>
            {lines.length > 1 ? <button className="button button--quiet" type="button" aria-label="Retirer cet ingrédient" onClick={() => setLines(current => current.filter((_, i) => i !== index))}>Retirer</button> : null}
          </div>;
        })}
      </div>
      <div className="recipe-actions"><button className="button button--primary" type="submit" disabled={saving || tracked.length === 0}>{saving ? "Enregistrement…" : "Enregistrer la recette"}</button>
        <button className="button button--secondary" type="button" onClick={reset}>Nouvelle recette</button></div>
    </form> : <p>Consultation des recettes uniquement : votre rôle ne permet pas de les modifier.</p>}
    <h3>Recettes enregistrées</h3>
    {loading ? <p>Chargement…</p> : recipes.length ? <div className="inventory-list">{recipes.map(recipe => <article className="recipe-card" key={recipe.id}>
      <div className="recipe-card__top"><div><strong>{recipe.name}</strong><small>Produit vendu : {recipe.productName}</small></div>
        {canEdit ? <button className="button button--secondary" type="button" onClick={() => edit(recipe)}>Modifier</button> : null}</div>
      <ul>{recipe.ingredients.map(line => <li key={line.productId}>{line.name} — {line.quantity} {line.unit}</li>)}</ul>
    </article>)}</div> : <p>Aucune recette. Créez une première fiche pour activer la consommation automatique des ingrédients lors de la finalisation des commandes.</p>}
  </section>;
}
