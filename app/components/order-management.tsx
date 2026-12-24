"use client";

import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import { openCommerceDatabase } from "@/src/offline/database";
import { enqueueLocalMutation, listLocalRecords, listOutboxJobs, claimNextOutboxJob, acknowledgeOutboxJob, markOutboxJobConflict, markOutboxJobFailed } from "@/src/offline/outbox";
import { applyOrderPullPage, cacheOrderSnapshots, getOrderCursor } from "@/src/offline/order-cache";
import { getOrCreateDeviceId, cacheProductSnapshots } from "@/src/offline/product-cache";
import type { LocalRecord, OutboxJob } from "@/src/offline/types";
import type { PullResponse, PushMutationResult } from "@/src/sync/protocol";

type Product={id:string;name:string;price:string;currencyCode:string;unit:string};
type Line={productId:string;quantity:string};
type Order={id:string;orderNumber:string;status:string;fulfillmentType:string;currencyCode:string;total:string;version:number;serverVersion:number;createdAt:string;lines:Array<{productId:string;productName:string;quantity:string;unitPrice:string;lineTotal:string}>};
const statuses:Record<string,string>={DRAFT:"Brouillon",CONFIRMED:"Confirmée",IN_PREPARATION:"En préparation",READY:"Prête",COMPLETED:"Terminée",CANCELLED:"Annulée"};
const next:Record<string,string[]>={DRAFT:["CONFIRMED","CANCELLED"],CONFIRMED:["IN_PREPARATION","READY","COMPLETED","CANCELLED"],IN_PREPARATION:["READY","CANCELLED"],READY:["COMPLETED","CANCELLED"],COMPLETED:[],CANCELLED:[]};
function toOrder(r:LocalRecord):Order|null{
 if(!r.data||typeof r.data!=="object"||Array.isArray(r.data))return null;const d=r.data as Record<string,unknown>;
 if(typeof d.orderNumber!=="string"||!Array.isArray(d.lines))return null;
 return {id:r.id,orderNumber:d.orderNumber,status:typeof d.status==="string"?d.status:"DRAFT",fulfillmentType:typeof d.fulfillmentType==="string"?d.fulfillmentType:"COUNTER",
 currencyCode:typeof d.currencyCode==="string"?d.currencyCode:"HTG",total:typeof d.total==="string"?d.total:"0.00",version:r.version,serverVersion:r.serverVersion??0,
 createdAt:typeof d.createdAt==="string"?d.createdAt:r.updatedAt,lines:d.lines as Order["lines"]};
}
export function OrderManagement({commerceId,canCreate,canUpdate}:{commerceId:string;canCreate:boolean;canUpdate:boolean}){
 const[db,setDb]=useState<IDBDatabase|null>(null),[orders,setOrders]=useState<Order[]>([]),[products,setProducts]=useState<Product[]>([]);
 const[lines,setLines]=useState<Line[]>([{productId:"",quantity:"1"}]),[fulfillment,setFulfillment]=useState("COUNTER"),[note,setNote]=useState("");
 const[pending,setPending]=useState(0),[conflicts,setConflicts]=useState<OutboxJob[]>([]),[online,setOnline]=useState(true),[loading,setLoading]=useState(true),[syncing,setSyncing]=useState(false),[error,setError]=useState(""),[message,setMessage]=useState("");
 const refresh=useCallback(async(database:IDBDatabase)=>{const [records,jobs]=await Promise.all([listLocalRecords(database,"order"),listOutboxJobs(database)]);
 setOrders(records.filter(r=>!r.deleted).map(toOrder).filter((o):o is Order=>o!==null).sort((a,b)=>b.createdAt.localeCompare(a.createdAt)));
 setPending(jobs.filter(j=>j.entity==="order"&&j.status!=="conflict").length);setConflicts(jobs.filter(j=>j.entity==="order"&&j.status==="conflict"));},[]);
 const sync=useCallback(async(database:IDBDatabase)=>{if(!navigator.onLine)return;setSyncing(true);try{const deviceId=await getOrCreateDeviceId(database);
 for(let i=0;i<50;i++){const job=await claimNextOutboxJob(database,Date.now(),30000,"order");if(!job)break;
 try{const response=await fetch("/api/sync/orders/push",{method:"POST",credentials:"same-origin",cache:"no-store",headers:{"Content-Type":"application/json"},body:JSON.stringify({protocolVersion:1,deviceId,mutations:[{idempotencyKey:job.idempotencyKey,entity:job.entity,entityId:job.entityId,operation:job.operation,payload:job.payload,baseVersion:job.baseVersion,localVersion:job.localVersion}]})});
 const body=await response.json() as {results?:PushMutationResult[];error?:string};if(!response.ok||!body.results?.[0]){const reason=body.error??"Synchronisation refusée.";if(response.status>=400&&response.status<500)await markOutboxJobConflict(database,job.id,job.leaseToken!,reason);else await markOutboxJobFailed(database,job.id,job.leaseToken!,reason);if(response.status>=500)throw new Error(reason);continue;}
 const result=body.results[0];if(result.status==="rejected"||result.status==="conflict")await markOutboxJobConflict(database,job.id,job.leaseToken!,result.status==="rejected"?result.message:"La commande a été modifiée sur un autre appareil.");else await acknowledgeOutboxJob(database,job.id,job.leaseToken!,result.serverVersion);
 }catch(cause){const jobs=await listOutboxJobs(database);if(jobs.some(j=>j.id===job.id&&j.status==="processing"))await markOutboxJobFailed(database,job.id,job.leaseToken!,cause instanceof Error?cause.message:"Erreur réseau.");throw cause;}}
 let cursor=await getOrderCursor(database);for(let i=0;i<20;i++){const url=new URL("/api/sync/orders/pull",window.location.origin);if(cursor)url.searchParams.set("cursor",cursor);url.searchParams.set("limit","200");const response=await fetch(url,{credentials:"same-origin",cache:"no-store"});if(!response.ok)throw new Error("Récupération des commandes distantes impossible.");const page=await response.json() as PullResponse;await applyOrderPullPage(database,commerceId,page.changes,page.nextCursor);cursor=page.nextCursor;if(!page.hasMore)break;}
 setMessage("Commandes synchronisées.");}finally{setSyncing(false);await refresh(database);}},[commerceId,refresh]);
 const load=useCallback(async()=>{setLoading(true);setError("");setOnline(navigator.onLine);try{const database=await openCommerceDatabase(commerceId);setDb(database);await refresh(database);
 if(navigator.onLine){try{const [ordersResponse,productsResponse]=await Promise.all([fetch("/api/orders",{credentials:"same-origin",cache:"no-store"}),fetch("/api/products",{credentials:"same-origin",cache:"no-store"})]);
 if(ordersResponse.ok){const data=await ordersResponse.json() as {orders:Record<string,unknown>[]};await cacheOrderSnapshots(database,commerceId,data.orders);}
 if(productsResponse.ok){const data=await productsResponse.json() as {products:Record<string,unknown>[]};await cacheProductSnapshots(database,commerceId,data.products);for(const p of data.products){if(typeof p.id==="string"&&typeof p.name==="string"&&typeof p.price==="string"&&typeof p.currencyCode==="string")setProducts(old=>old.some(x=>x.id===p.id)?old:[...old,{id:p.id as string,name:p.name as string,price:p.price as string,currencyCode:p.currencyCode as string,unit:typeof p.unit==="string"?p.unit:"unité"}]);}}
 await sync(database);}catch{setMessage("Serveur indisponible : affichage des commandes locales.");}}
 const localProducts=await listLocalRecords(database,"product");setProducts(old=>{const merged=[...old];for(const r of localProducts){if(r.deleted||!r.data||typeof r.data!=="object"||Array.isArray(r.data))continue;const p=r.data as Record<string,unknown>;if(typeof p.name==="string"&&typeof p.price==="string"&&typeof p.currencyCode==="string"&&!merged.some(x=>x.id===r.id))merged.push({id:r.id,name:p.name,price:p.price,currencyCode:p.currencyCode,unit:typeof p.unit==="string"?p.unit:"unité"});}return merged;});
 await refresh(database);}catch(cause){setError(cause instanceof Error?cause.message:"Ouverture des données locales impossible.");}finally{setLoading(false);}},[commerceId,refresh,sync]);
 useEffect(()=>{void load();},[load]);
 useEffect(()=>{const on=()=>{setOnline(true);if(db)void sync(db).catch(e=>setError(e instanceof Error?e.message:"Synchronisation impossible."));};const off=()=>setOnline(false);window.addEventListener("online",on);window.addEventListener("offline",off);return()=>{window.removeEventListener("online",on);window.removeEventListener("offline",off);};},[db,sync]);
 async function create(event:FormEvent<HTMLFormElement>){event.preventDefault();if(!db||!canCreate)return;setError("");try{const valid=lines.filter(l=>l.productId&&/^\d{1,8}(?:\.\d{1,3})?$/.test(l.quantity)&&Number(l.quantity)>0);if(!valid.length)throw new Error("Ajoutez au moins un article avec une quantité valide.");
 const id=crypto.randomUUID();const currency=products.find(p=>p.id===valid[0]!.productId)?.currencyCode;if(!currency||valid.some(line=>products.find(p=>p.id===line.productId)?.currencyCode!==currency))throw new Error("Tous les articles doivent utiliser la même devise.");
 const localLines=valid.map(line=>{const product=products.find(p=>p.id===line.productId)!;const quantity=Number(line.quantity);return{productId:product.id,productName:product.name,quantity:line.quantity,unit:product.unit,unitPrice:product.price,lineTotal:(Number(product.price)*quantity).toFixed(2)};});
 const localOrderNumber="LOCAL-"+id.slice(0,8).toUpperCase();await enqueueLocalMutation(db,commerceId,{entity:"order",entityId:id,operation:"create",baseVersion:0,payload:{orderNumber:localOrderNumber,customerId:null,fulfillmentType:fulfillment,note:note.trim()||null,currencyCode:currency,total:localLines.reduce((sum,line)=>sum+Number(line.lineTotal),0).toFixed(2),lines:localLines}});
 setLines([{productId:"",quantity:"1"}]);setNote("");await refresh(db);setMessage(navigator.onLine?"Commande enregistrée localement ; synchronisation en cours.":"Commande enregistrée hors ligne.");if(navigator.onLine)await sync(db);
 }catch(cause){setError(cause instanceof Error?cause.message:"Création de commande impossible.");}}
 async function transition(order:Order,status:string){if(!db||!canUpdate)return;try{const current=(await listLocalRecords(db,"order")).find(r=>r.id===order.id);if(!current)throw new Error("Commande locale introuvable.");
 const data=current.data&&typeof current.data==="object"&&!Array.isArray(current.data)?current.data as Record<string,unknown>:{};
 await enqueueLocalMutation(db,commerceId,{entity:"order",entityId:order.id,operation:"update",baseVersion:current.serverVersion,expectedLocalVersion:current.version,payload:{...data,status}});
 await refresh(db);if(navigator.onLine)await sync(db);else setMessage("Statut enregistré hors ligne ; synchronisation à la reconnexion.");}catch(cause){setError(cause instanceof Error?cause.message:"Modification impossible.");}}
 return <section className="order-management">
 <div className="catalogue-status"><span className={"status-dot"+(online?" status-dot--online":"")}/>{online?"En ligne":"Hors ligne"} · {pending} en attente · {conflicts.length} conflit(s)
 <button className="button button--secondary" type="button" disabled={!online||syncing} onClick={()=>db&&void sync(db)}>{syncing?"Synchronisation…":"Synchroniser"}</button></div>
 {error?<p className="form-error" role="alert">{error}</p>:null}{message?<p className="form-hint" role="status">{message}</p>:null}
 {conflicts.length>0?<p className="form-hint" role="alert">Certaines commandes présentent des conflits multi-appareils. Les données locales sont conservées ; leur arbitrage sera ajouté dans une prochaine étape.</p>:null}
 {canCreate?<form className="workspace-card product-form" onSubmit={create}><h2>Nouvelle commande</h2>
 {lines.map((line,index)=><div className="product-form__row" key={index}><label className="form-field"><span>Article</span><select className="form-input" required value={line.productId} onChange={e=>setLines(old=>old.map((v,i)=>i===index?{...v,productId:e.target.value}:v))}><option value="">Choisir un produit</option>{products.filter(p=>p.currencyCode===(products.find(x=>x.id===line.productId)?.currencyCode??p.currencyCode)).map(p=><option key={p.id} value={p.id}>{p.name} — {p.price} {p.currencyCode}</option>)}</select></label><label className="form-field"><span>Quantité</span><input className="form-input" inputMode="decimal" required value={line.quantity} onChange={e=>setLines(old=>old.map((v,i)=>i===index?{...v,quantity:e.target.value}:v))}/></label>{lines.length>1?<button type="button" className="button button--secondary" onClick={()=>setLines(old=>old.filter((_,i)=>i!==index))}>Retirer</button>:null}</div>)}
 <button type="button" className="button button--secondary" onClick={()=>setLines(old=>[...old,{productId:"",quantity:"1"}])} disabled={lines.length>=100}>Ajouter un article</button>
 <label className="form-field"><span>Mode de traitement</span><select className="form-input" value={fulfillment} onChange={e=>setFulfillment(e.target.value)}><option value="COUNTER">Comptoir</option><option value="PICKUP">À emporter</option><option value="DELIVERY">Livraison</option><option value="DINE_IN">Sur place</option><option value="SERVICE">Prestation</option></select></label>
 <label className="form-field"><span>Note (facultatif)</span><textarea className="form-input" maxLength={1000} value={note} onChange={e=>setNote(e.target.value)}/></label>
 <button className="button button--primary" type="submit" disabled={loading||products.length===0}>Enregistrer la commande</button></form>:null}
 <section className="workspace-card"><h2>Commandes récentes</h2>{loading?<p>Chargement…</p>:orders.length===0?<p className="form-hint">Aucune commande enregistrée.</p>:orders.map(order=><article className="orders-list__item" key={order.id}><div><strong>{order.orderNumber}</strong><p>{order.lines.length} article(s) · {new Date(order.createdAt).toLocaleString("fr-FR")}</p>{order.lines.map((line,i)=><small key={line.productId??i}>{line.productName} × {line.quantity}</small>)}</div><div className="orders-list__summary"><strong>{order.total} {order.currencyCode}</strong><span>{statuses[order.status]??order.status}</span>{canUpdate&&next[order.status]?.length?<select className="form-input" aria-label={"Nouveau statut pour "+order.orderNumber} value="" onChange={e=>{if(e.target.value)void transition(order,e.target.value);}}><option value="">Changer le statut</option>{next[order.status].map(s=><option key={s} value={s}>{statuses[s]}</option>)}</select>:null}</div></article>)}</section>
 </section>;
}
