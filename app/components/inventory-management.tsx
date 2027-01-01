"use client";
import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import { openCommerceDatabase, META_STORE, RECORDS_STORE, requestResult, transactionDone } from "@/src/offline/database";
import { enqueueLocalMutation, listLocalRecords, listOutboxJobs, claimNextOutboxJob, acknowledgeOutboxJob, markOutboxJobConflict, markOutboxJobFailed } from "@/src/offline/outbox";
import type { JsonValue, LocalRecord, OutboxJob } from "@/src/offline/types";
type Stock={productId:string;productName:string;sku:string|null;unit:string;quantity:string;version:number;minimumStock?:string;lowStock?:boolean;updatedAt:string};
type Movement={id:string;productName:string;type:string;quantityDelta:string;quantityAfter:string;reason:string;createdAt:string;unit:string};
type MovementType="RECEIPT"|"ISSUE"|"WASTE"|"ADJUSTMENT+"|"ADJUSTMENT-"|"COUNT";
type Draft={productId:string;type:MovementType;quantity:string;reason:string;reference:string};
function stockFromRecord(record:LocalRecord):Stock|null{
 if(!record.data||typeof record.data!=="object"||Array.isArray(record.data))return null;
 const d=record.data as Record<string,unknown>;if(typeof d.productName!=="string"||typeof d.quantity!=="string")return null;
 return {productId:record.id,productName:d.productName,sku:typeof d.sku==="string"?d.sku:null,unit:typeof d.unit==="string"?d.unit:"unité",quantity:d.quantity,version:record.version,minimumStock:typeof d.minimumStock==="string"?d.minimumStock:"0.000",lowStock:typeof d.lowStock==="boolean"?d.lowStock:false,updatedAt:record.updatedAt};
}
export function InventoryManagement({commerceId,canAdjust,canCount}:{commerceId:string;canAdjust:boolean;canCount:boolean}){
 const [db,setDb]=useState<IDBDatabase|null>(null),[items,setItems]=useState<Stock[]>([]);
 const [draft,setDraft]=useState<Draft>({productId:"",type:"RECEIPT",quantity:"",reason:"",reference:""});
 const [pending,setPending]=useState(0),[conflicts,setConflicts]=useState<OutboxJob[]>([]),[history,setHistory]=useState<Movement[]>([]);
 const [online,setOnline]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState(""),[message,setMessage]=useState("");\n const [thresholdDrafts,setThresholdDrafts]=useState<Record<string,string>>({});
 const refresh=useCallback(async(database:IDBDatabase)=>{
  const records=await listLocalRecords(database,"inventory-adjustment");
  setItems(records.filter(r=>!r.deleted).map(stockFromRecord).filter((x):x is Stock=>x!==null).sort((a,b)=>a.productName.localeCompare(b.productName)));
  const jobs=(await listOutboxJobs(database)).filter(j=>j.entity==="inventory-adjustment");
  setPending(jobs.filter(j=>j.status!=="conflict").length);setConflicts(jobs.filter(j=>j.status==="conflict"));
  setHistory(records.filter(r=>r.data&&typeof r.data==="object"&&!Array.isArray(r.data)&&typeof (r.data as Record<string,unknown>).quantityDelta==="string"&&typeof (r.data as Record<string,unknown>).createdAt==="string"&&typeof (r.data as Record<string,unknown>).productName==="string")
   .map(r=>r.data as unknown as Movement).sort((a,b)=>b.createdAt.localeCompare(a.createdAt)).slice(0,50));
 },[]);
 const sync=useCallback(async(database:IDBDatabase)=>{
  if(!navigator.onLine)return;setBusy(true);
  try{
   const metaTx=database.transaction(META_STORE,"readonly");
   const deviceEntry=await requestResult<{key:string;value:string}|undefined>(metaTx.objectStore(META_STORE).get("device-id"));
   const deviceId=deviceEntry?.value??crypto.randomUUID();
   if(!deviceEntry){const tx=database.transaction(META_STORE,"readwrite"),done=transactionDone(tx);tx.objectStore(META_STORE).put({key:"device-id",value:deviceId});await done;}
   for(let count=0;count<50;count++){
    const job=await claimNextOutboxJob(database,Date.now(),30000,"inventory-adjustment");if(!job)break;
    try{
     const response=await fetch("/api/sync/inventory/push",{method:"POST",credentials:"same-origin",cache:"no-store",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({protocolVersion:1,deviceId,mutations:[{idempotencyKey:job.idempotencyKey,entity:job.entity,entityId:job.entityId,operation:job.operation,payload:job.payload,baseVersion:job.baseVersion,localVersion:job.localVersion}]})});
     const result=await response.json() as {results?:Array<{status:string;serverVersion:number}>;error?:string};
     if(!response.ok||!result.results?.[0]){
      const reason=result.error??"Synchronisation impossible.";
      if(response.status>=400&&response.status<500)await markOutboxJobConflict(database,job.id,job.leaseToken!,reason);
      else await markOutboxJobFailed(database,job.id,job.leaseToken!,reason);
      if(response.status>=400&&response.status<500)break;
      throw new Error(reason);
     }
     const outcome=result.results[0];
     if(outcome.status==="conflict"){await markOutboxJobConflict(database,job.id,job.leaseToken!,"Modification concurrente du stock : vérification requise.");break;}
     await acknowledgeOutboxJob(database,job.id,job.leaseToken!,outcome.serverVersion);
    }catch(cause){
     const current=(await listOutboxJobs(database)).find(j=>j.id===job.id);
     if(current?.status==="processing")await markOutboxJobFailed(database,job.id,job.leaseToken!,cause instanceof Error?cause.message:"Erreur de synchronisation.");
     throw cause;
    }
   }
   let remainingJobs=await listOutboxJobs(database);
   const conflictedProductIds=new Set(remainingJobs.filter(j=>j.entity==="inventory-adjustment"&&j.status==="conflict"&&j.payload&&typeof j.payload==="object"&&!Array.isArray(j.payload)&&typeof j.payload.productId==="string").map(j=>(j.payload as Record<string,unknown>).productId as string));
   if(conflictedProductIds.size){
    const refreshResponse=await fetch("/api/inventory",{credentials:"same-origin",cache:"no-store"});
    if(refreshResponse.ok){
     const refreshBody=await refreshResponse.json() as {items:Stock[]};
     const tx=database.transaction(RECORDS_STORE,"readwrite"),done=transactionDone(tx),store=tx.objectStore(RECORDS_STORE);
     for(const item of refreshBody.items)if(conflictedProductIds.has(item.productId))
      store.put({id:item.productId,commerceId,entity:"inventory-adjustment",version:item.version,serverVersion:item.version,updatedAt:item.updatedAt,dirty:false,deleted:false,data:item} satisfies LocalRecord);
     await done;
    }
    const queued=(await listOutboxJobs(database)).filter(j=>j.entity==="inventory-adjustment"&&j.status!=="conflict"&&j.payload&&typeof j.payload==="object"&&!Array.isArray(j.payload)&&typeof j.payload.productId==="string"&&conflictedProductIds.has(j.payload.productId as string));
    for(const job of queued){
     const tx=database.transaction("outbox","readwrite"),done=transactionDone(tx),store=tx.objectStore("outbox");
     const current=await requestResult<OutboxJob|undefined>(store.get(job.id));
     if(current)store.put({...current,status:"conflict",leaseToken:null,leaseUntil:null,lastError:"Mouvement dépendant d'un mouvement précédent en conflit."});
     await done;
    }
    remainingJobs=await listOutboxJobs(database);
   }

   const localStocks=await listLocalRecords(database,"inventory-adjustment");
   const cleanTx=database.transaction(RECORDS_STORE,"readwrite"),cleanDone=transactionDone(cleanTx),cleanStore=cleanTx.objectStore(RECORDS_STORE);
   for(const local of localStocks){
    const isMovement=local.data&&typeof local.data==="object"&&!Array.isArray(local.data)&&typeof (local.data as Record<string,unknown>).quantityDelta==="string";
    if(isMovement)continue;
    const queued=remainingJobs.some(j=>j.entity==="inventory-adjustment"&&j.payload&&typeof j.payload==="object"&&!Array.isArray(j.payload)&&j.payload.productId===local.id);
    if(local.dirty&&!queued)cleanStore.put({...local,dirty:false,serverVersion:local.version});
   }
   await cleanDone;
   const cursorTx=database.transaction(META_STORE,"readonly");
   const cursorEntry=await requestResult<{key:string;value:string}|undefined>(cursorTx.objectStore(META_STORE).get("inventory-cursor"));
   let cursor=cursorEntry?.value??null;
   for(let page=0;page<20;page++){
    const url=new URL("/api/sync/inventory/pull",window.location.origin);if(cursor)url.searchParams.set("cursor",cursor);url.searchParams.set("limit","200");
    const response=await fetch(url,{credentials:"same-origin",cache:"no-store"});if(!response.ok)throw new Error("Téléchargement du stock impossible.");
    const body=await response.json() as {changes:Array<{entityId:string;serverVersion:number;data:{[key:string]:JsonValue}}>;nextCursor:string;hasMore:boolean};
    const remaining=await listOutboxJobs(database);
    const tx=database.transaction([RECORDS_STORE,META_STORE],"readwrite"),done=transactionDone(tx),store=tx.objectStore(RECORDS_STORE);
    for(const change of body.changes){
     const local=await requestResult<LocalRecord|undefined>(store.get(["inventory-adjustment",change.entityId]));
     const hasPending=remaining.some(j=>j.entity==="inventory-adjustment"&&j.status!=="conflict"&&j.payload&&typeof j.payload==="object"&&!Array.isArray(j.payload)&&j.payload.productId===change.entityId);
     if(local?.dirty||hasPending)continue;
     store.put({id:change.entityId,commerceId,entity:"inventory-adjustment",version:change.serverVersion,serverVersion:change.serverVersion,updatedAt:String(change.data.updatedAt??new Date().toISOString()),dirty:false,deleted:false,data:change.data} satisfies LocalRecord);
    }
    tx.objectStore(META_STORE).put({key:"inventory-cursor",value:body.nextCursor});await done;cursor=body.nextCursor;if(!body.hasMore)break;
   }
   const movementResponse=await fetch("/api/inventory/movements",{credentials:"same-origin",cache:"no-store"});
   if(movementResponse.ok){
    const movementBody=await movementResponse.json() as {movements:Array<Movement&{productId:string;sku:string|null;reference:string|null;version:number}>};
    const tx=database.transaction(RECORDS_STORE,"readwrite"),done=transactionDone(tx);
    for(const movement of movementBody.movements)tx.objectStore(RECORDS_STORE).put({id:movement.id,commerceId,entity:"inventory-adjustment",version:movement.version,serverVersion:movement.version,
     updatedAt:movement.createdAt,dirty:false,deleted:false,data:movement} satisfies LocalRecord);
    await done;
   }
   setMessage("Stock synchronisé.");
  }finally{setBusy(false);await refresh(database);}
 },[commerceId,refresh]);
 useEffect(()=>{
  let active=true;const onNetwork=()=>setOnline(navigator.onLine);
  window.addEventListener("online",onNetwork);window.addEventListener("offline",onNetwork);
  void(async()=>{
   const database=await openCommerceDatabase(commerceId);if(!active){database.close();return;}setDb(database);
   try{
    const response=await fetch("/api/inventory",{credentials:"same-origin",cache:"no-store"});
    if(response.ok){const body=await response.json() as {items:Stock[]};const tx=database.transaction(RECORDS_STORE,"readwrite"),done=transactionDone(tx);
     for(const item of body.items){const old=await requestResult<LocalRecord|undefined>(tx.objectStore(RECORDS_STORE).get(["inventory-adjustment",item.productId]));
      if(!old?.dirty)tx.objectStore(RECORDS_STORE).put({id:item.productId,commerceId,entity:"inventory-adjustment",version:item.version,serverVersion:item.version,updatedAt:item.updatedAt,dirty:false,deleted:false,data:item} satisfies LocalRecord);}
     await done;}
    const historyResponse=await fetch("/api/inventory/movements",{credentials:"same-origin",cache:"no-store"});
    if(historyResponse.ok){const historyBody=await historyResponse.json() as {movements:Array<Movement&{productId:string;sku:string|null;reference:string|null;quantityDelta:string;quantityAfter:string;version:number}>};
     const tx=database.transaction(RECORDS_STORE,"readwrite"),done=transactionDone(tx);
     for(const movement of historyBody.movements)tx.objectStore(RECORDS_STORE).put({id:movement.id,commerceId,entity:"inventory-adjustment",version:movement.version,serverVersion:movement.version,
      updatedAt:movement.createdAt,dirty:false,deleted:false,data:movement} satisfies LocalRecord);
     await done;}
   }catch{/* Le cache local reste disponible hors ligne. */}
   await refresh(database);if(navigator.onLine)await sync(database);
  })().catch((e:unknown)=>setError(e instanceof Error?e.message:"Stock indisponible."));
  return()=>{active=false;window.removeEventListener("online",onNetwork);window.removeEventListener("offline",onNetwork);};
 },[commerceId,refresh,sync]);
 async function saveThreshold(productId:string){\n  if(!canAdjust)return;setError("");setMessage("");const item=items.find(x=>x.productId===productId);const minimumStock=thresholdDrafts[productId]??item?.minimumStock??"0";\n  if(!item||!/^\\d{1,11}(?:\\.\\d{1,3})?$/.test(minimumStock)||Number(minimumStock)<0){setError("Seuil de stock invalide.");return;}\n  try{const response=await fetch("/api/inventory/threshold",{method:"PUT",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify({productId,minimumStock})});const body=await response.json() as {error?:string};if(!response.ok)throw new Error(body.error??"Mise à jour du seuil impossible.");\n   const updated={...item,minimumStock,lowStock:Number(item.quantity)<=Number(minimumStock)};const tx=db!.transaction(RECORDS_STORE,"readwrite"),done=transactionDone(tx);tx.objectStore(RECORDS_STORE).put({id:productId,commerceId,entity:"inventory-adjustment",version:item.version,serverVersion:item.version,updatedAt:new Date().toISOString(),dirty:false,deleted:false,data:updated} satisfies LocalRecord);await done;await refresh(db!);setMessage("Seuil d’alerte mis à jour.");\n  }catch(cause){setError(cause instanceof Error?cause.message:"Mise à jour impossible.");}\n }\n async function discardConflict(job:OutboxJob){
  if(!db||job.status!=="conflict"||!window.confirm("Ce mouvement n'a pas été appliqué. Voulez-vous l'ignorer définitivement après vérification ?"))return;
  const tx=db.transaction(["outbox",RECORDS_STORE],"readwrite"),done=transactionDone(tx);
  const current=await requestResult<OutboxJob|undefined>(tx.objectStore("outbox").get(job.id));
  if(current?.status==="conflict"){tx.objectStore("outbox").delete(job.id);tx.objectStore(RECORDS_STORE).delete(["inventory-adjustment",job.entityId]);}
  await done;await refresh(db);
 }
 async function submit(event:FormEvent<HTMLFormElement>){
  event.preventDefault();if(!db||!canAdjust)return;setError("");setMessage("");
  const item=items.find(x=>x.productId===draft.productId);if(!item){setError("Sélectionnez un produit.");return;}
  const amount=Number(draft.quantity);if(!Number.isFinite(amount)||amount<0||(draft.type!=="COUNT"&&amount===0)||!/^\d{1,11}(?:\.\d{1,3})?$/.test(draft.quantity)){setError("Quantité invalide.");return;}
  const delta=draft.type==="COUNT"?amount-Number(item.quantity):draft.type==="ISSUE"||draft.type==="WASTE"||draft.type==="ADJUSTMENT-"?-amount:amount;if(draft.type==="COUNT"&&amount<0){setError("La quantité comptée doit être positive ou nulle.");return;}if(delta===0){setMessage("Aucun écart constaté : aucun mouvement nécessaire.");return;}if(Number(item.quantity)+delta<0){setError("Stock insuffisant.");return;}
  try{
   const movementId=crypto.randomUUID();
   await enqueueLocalMutation(db,commerceId,{entity:"inventory-adjustment",entityId:movementId,operation:"create",baseVersion:item.version,
    payload:{productId:item.productId,type:draft.type==="COUNT"?"COUNT":draft.type==="ISSUE"||draft.type==="WASTE"?"ISSUE":draft.type==="RECEIPT"?"RECEIPT":"ADJUSTMENT",quantityDelta:delta.toFixed(3),reason:(draft.type==="WASTE"?"Perte : ":"")+draft.reason.trim(),reference:draft.reference.trim()||null}});
   const tx=db.transaction(RECORDS_STORE,"readwrite"),done=transactionDone(tx);
   tx.objectStore(RECORDS_STORE).put({id:item.productId,commerceId,entity:"inventory-adjustment",version:item.version+1,serverVersion:item.version,updatedAt:new Date().toISOString(),dirty:true,deleted:false,
    data:{...item,quantity:(Number(item.quantity)+delta).toFixed(3),version:item.version+1}} satisfies LocalRecord);
   await done;setDraft({...draft,quantity:"",reason:"",reference:""});await refresh(db);setMessage("Mouvement enregistré localement.");if(navigator.onLine)await sync(db);
  }catch(e){setError(e instanceof Error?e.message:"Mouvement non enregistré.");}
 }
 return <section className="workspace-card inventory-panel">
  <div className="inventory-status"><span>{online?"En ligne":"Hors ligne"}</span><span>{pending} en attente</span><span>{conflicts.length} conflit(s)</span>
   <button className="button button--secondary" type="button" disabled={!online||busy} onClick={()=>db&&void sync(db)}>{busy?"Synchronisation…":"Synchroniser"}</button></div>
  {error?<p role="alert" className="form-error">{error}</p>:null}{message?<p role="status" className="form-success">{message}</p>:null}
  {canAdjust?<form className="inventory-form" onSubmit={submit}><h2>Enregistrer un mouvement</h2>
   <label>Produit<select required value={draft.productId} onChange={e=>setDraft({...draft,productId:e.target.value})}><option value="">Choisir un produit</option>{items.map(i=><option key={i.productId} value={i.productId}>{i.productName}{i.sku?" · "+i.sku:""}</option>)}</select></label>
   <label>Type<select value={draft.type} onChange={e=>setDraft({...draft,type:e.target.value as MovementType})}><option value="RECEIPT">Approvisionnement / entrée</option><option value="ISSUE">Sortie de stock</option><option value="WASTE">Perte / gaspillage</option><option value="ADJUSTMENT+">Ajustement positif</option><option value="ADJUSTMENT-">Ajustement négatif</option>{canCount?<option value="COUNT">Inventaire physique (quantité réelle)</option>:null}</select></label>
   <label>{draft.type==="COUNT"?"Quantité comptée":"Quantité"}<input required inputMode="decimal" pattern="\d+(\.\d{1,3})?" value={draft.quantity} onChange={e=>setDraft({...draft,quantity:e.target.value})}/></label>
   <label>Motif<input required maxLength={500} value={draft.reason} onChange={e=>setDraft({...draft,reason:e.target.value})}/></label>
   <label>{draft.type==="RECEIPT"?"Fournisseur / facture / bon (facultatif)":"Référence (facultatif)"}<input maxLength={120} value={draft.reference} onChange={e=>setDraft({...draft,reference:e.target.value})}/></label>
   <button className="button button--primary" type="submit">Enregistrer le mouvement</button>
  </form>:null}
  <h2>État du stock</h2>
  {items.length?<div className="inventory-list">{items.map(i=><article className="inventory-row" key={i.productId}><div><strong>{i.productName}</strong><small>{i.sku??"Sans SKU"} · {i.unit}</small></div><div className="inventory-row__stock"><strong>{i.quantity} {i.unit}{i.lowStock?<small className="inventory-alert"> · Stock bas (seuil {i.minimumStock} {i.unit})</small>:null}</strong>{canAdjust?<div className="inventory-threshold"><label className="sr-only" htmlFor={"threshold-"+i.productId}>Seuil d’alerte pour {i.productName}</label><input id={"threshold-"+i.productId} aria-label={"Seuil d’alerte pour "+i.productName} inputMode="decimal" value={thresholdDrafts[i.productId]??i.minimumStock??"0"} onChange={e=>setThresholdDrafts(current=>({...current,[i.productId]:e.target.value}))}/><button className="button button--secondary" type="button" onClick={()=>void saveThreshold(i.productId)}>Seuil</button></div>:null}</div></article>)}</div>:<p>Aucun produit avec suivi de stock. Activez « Suivi de stock » dans le catalogue.</p>}
  <h2>Historique récent</h2>
  {history.length?<div className="inventory-list">{history.map(m=><article className="inventory-row" key={m.id}><div><strong>{m.productName} · {m.type}</strong><small>{m.reason} · {new Date(m.createdAt).toLocaleString("fr-FR")}</small></div><strong>{m.quantityDelta} {m.unit}</strong></article>)}</div>:<p>Aucun mouvement synchronisé pour le moment.</p>}
  {conflicts.length?<div role="alert"><h3>Mouvements à vérifier</h3><p>Ces mouvements n’ont pas été appliqués. Vérifiez le stock courant, puis créez un nouveau mouvement si nécessaire. Vous pouvez ensuite ignorer chaque demande non appliquée.</p>
   {conflicts.map(job=>{const payload=job.payload&&typeof job.payload==="object"&&!Array.isArray(job.payload)?job.payload as Record<string,unknown>:{};const product=items.find(i=>i.productId===payload.productId);
    return <article className="inventory-row" key={job.id}><div><strong>{product?.productName??"Produit"}</strong><small>{String(payload.quantityDelta??"")} · {job.lastError??"Conflit de synchronisation"}</small></div>
     <button className="button button--secondary" type="button" onClick={()=>void discardConflict(job)}>Ignorer le mouvement non appliqué</button></article>;
   })}</div>:null}
 </section>;
}