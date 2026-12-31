"use client";

import { useCallback, useEffect, useState } from "react";
import { openCommerceDatabase } from "@/src/offline/database";
import { enqueueLocalMutation, listLocalRecords, listOutboxJobs, claimNextOutboxJob, acknowledgeOutboxJob, markOutboxJobConflict, markOutboxJobFailed } from "@/src/offline/outbox";
import { applyOrderPullPage, cacheOrderSnapshots, getOrderCursor } from "@/src/offline/order-cache";
import { getOrCreateDeviceId } from "@/src/offline/product-cache";
import type { LocalRecord, OutboxJob } from "@/src/offline/types";
import type { PullResponse, PushMutationResult } from "@/src/sync/protocol";

type KitchenLine = { id:string; productName:string; quantity:string; note:string|null; kitchenStatus:string; kitchenVersion:number };
type KitchenOrder = { id:string; orderNumber:string; status:string; createdAt:string; tableLabel:string|null; areaName:string|null; guestName:string|null; note:string|null; version:number; serverVersion:number; lines:KitchenLine[] };
const next:Record<string,string>={NEW:"ACCEPTED",ACCEPTED:"PREPARING",PREPARING:"READY",READY:"SERVED"};
const labels:Record<string,string>={NEW:"Nouveau",ACCEPTED:"Accepté",PREPARING:"En préparation",READY:"Prêt",SERVED:"Servi"};
function isKitchenJob(job:OutboxJob):boolean {
  const payload=job.payload;
  return !!payload&&typeof payload==="object"&&!Array.isArray(payload)&&typeof payload.kitchenLineId==="string";
}
function kitchenOrderLabel(order:KitchenOrder):string {
  const statuses=order.lines.filter(line=>line.kitchenStatus!=="SERVED").map(line=>line.kitchenStatus);
  if(statuses.includes("NEW"))return "Nouvelle commande";
  if(statuses.includes("ACCEPTED")||statuses.includes("PREPARING"))
    return statuses.includes("READY")?"Préparation partielle":"En préparation";
  if(statuses.includes("READY"))return "Articles prêts";
  return order.status==="READY"?"Prête au service":"En cours";
}

function parseOrder(record:LocalRecord):KitchenOrder|null {
  if(!record.data||typeof record.data!=="object"||Array.isArray(record.data))return null;
  const d=record.data as Record<string,unknown>;
  if(typeof d.orderNumber!=="string"||!Array.isArray(d.lines))return null;
  return {id:record.id,orderNumber:d.orderNumber,status:typeof d.status==="string"?d.status:"CONFIRMED",
    createdAt:typeof d.createdAt==="string"?d.createdAt:record.updatedAt,tableLabel:typeof d.tableLabel==="string"?d.tableLabel:null,
    areaName:typeof d.areaName==="string"?d.areaName:null,guestName:typeof d.guestName==="string"?d.guestName:null,
    note:typeof d.note==="string"?d.note:null,version:record.version,serverVersion:record.serverVersion??0,
    lines:d.lines.filter((v):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v)).map(v=>({
      id:typeof v.id==="string"?v.id:"",productName:typeof v.productName==="string"?v.productName:"Article",
      quantity:typeof v.quantity==="string"?v.quantity:"1",note:typeof v.note==="string"?v.note:null,
      kitchenStatus:typeof v.kitchenStatus==="string"?v.kitchenStatus:"NEW",
      kitchenVersion:typeof v.kitchenVersion==="number"?v.kitchenVersion:1,
    })).filter(v=>v.id.length>0)};
}

export function KitchenManagement({commerceId,canManage}:{commerceId:string;canManage:boolean}) {
  const [db,setDb]=useState<IDBDatabase|null>(null),[orders,setOrders]=useState<KitchenOrder[]>([]);
  const [online,setOnline]=useState(true),[syncing,setSyncing]=useState(false),[error,setError]=useState(""),[message,setMessage]=useState("");
  const [pending,setPending]=useState(0),[conflicts,setConflicts]=useState(0);
  const refresh=useCallback(async(database:IDBDatabase)=>{
    const [records,jobs]=await Promise.all([listLocalRecords(database,"order"),listOutboxJobs(database)]);
    setOrders(records.filter(r=>!r.deleted).map(parseOrder).filter((v):v is KitchenOrder=>v!==null)
      .filter(o=>o.lines.some(line=>line.kitchenStatus!=="SERVED")&&["CONFIRMED","IN_PREPARATION","READY"].includes(o.status))
      .sort((a,b)=>a.createdAt.localeCompare(b.createdAt)));
    const kitchenJobs=jobs.filter(j=>j.entity==="order"&&isKitchenJob(j));
    setPending(kitchenJobs.filter(j=>j.status!=="conflict").length);
    setConflicts(kitchenJobs.filter(j=>j.status==="conflict").length);
  },[]);
  const sync=useCallback(async(database:IDBDatabase)=>{
    if(!navigator.onLine)return;
    setSyncing(true);
    try {
      const deviceId=await getOrCreateDeviceId(database);
      for(let i=0;i<50;i++){
        const job=await claimNextOutboxJob(database,Date.now(),30000,"order",isKitchenJob);if(!job)break;
        try{
          const response=await fetch("/api/sync/orders/push",{method:"POST",credentials:"same-origin",cache:"no-store",
            headers:{"Content-Type":"application/json"},body:JSON.stringify({protocolVersion:1,deviceId,mutations:[{
              idempotencyKey:job.idempotencyKey,entity:job.entity,entityId:job.entityId,operation:job.operation,
              payload:job.payload,baseVersion:job.baseVersion,localVersion:job.localVersion}]})});
          const body=await response.json() as {results?:PushMutationResult[];error?:string};
          if(!response.ok||!body.results?.[0]){const reason=body.error??"Synchronisation refusée.";
            if(response.status>=400&&response.status<500)await markOutboxJobConflict(database,job.id,job.leaseToken!,reason);
            else await markOutboxJobFailed(database,job.id,job.leaseToken!,reason);
            if(response.status>=500)throw new Error(reason);continue;}
          const result=body.results[0];
          if(result.status==="rejected"||result.status==="conflict")await markOutboxJobConflict(database,job.id,job.leaseToken!,result.status==="rejected"?result.message:"Article modifié sur un autre appareil.");
          else await acknowledgeOutboxJob(database,job.id,job.leaseToken!,result.serverVersion);
        }catch(cause){
          const jobs=await listOutboxJobs(database);
          if(jobs.some(j=>j.id===job.id&&j.status==="processing"))await markOutboxJobFailed(database,job.id,job.leaseToken!,cause instanceof Error?cause.message:"Erreur réseau.");
          throw cause;
        }
      }
      let cursor=await getOrderCursor(database);
      for(let i=0;i<20;i++){
        const url=new URL("/api/sync/orders/pull",window.location.origin);if(cursor)url.searchParams.set("cursor",cursor);
        url.searchParams.set("limit","200");
        const response=await fetch(url,{credentials:"same-origin",cache:"no-store"});
        if(!response.ok)throw new Error("Récupération des commandes impossible.");
        const page=await response.json() as PullResponse;
        await applyOrderPullPage(database,commerceId,page.changes,page.nextCursor);cursor=page.nextCursor;if(!page.hasMore)break;
      }
      setMessage("Cuisine synchronisée.");
    } finally {setSyncing(false);await refresh(database);}
  },[commerceId,refresh]);
  const load=useCallback(async()=>{
    setError("");setOnline(navigator.onLine);
    try{
      const database=await openCommerceDatabase(commerceId);setDb(database);await refresh(database);
      if(navigator.onLine){
        const response=await fetch("/api/kitchen/orders",{credentials:"same-origin",cache:"no-store"});
        if(!response.ok)throw new Error("Accès à la cuisine refusé ou indisponible.");
        const body=await response.json() as {orders:Record<string,unknown>[]};
        await cacheOrderSnapshots(database,commerceId,body.orders);await sync(database);
      }
      await refresh(database);
    }catch(cause){setError(cause instanceof Error?cause.message:"Chargement de la cuisine impossible.");}
  },[commerceId,refresh,sync]);
  useEffect(()=>{void load();},[load]);
  useEffect(()=>{const on=()=>{setOnline(true);if(db)void sync(db).catch(e=>setError(e instanceof Error?e.message:"Synchronisation impossible."));};
    const off=()=>setOnline(false);window.addEventListener("online",on);window.addEventListener("offline",off);
    return()=>{window.removeEventListener("online",on);window.removeEventListener("offline",off);};},[db,sync]);
  async function advance(order:KitchenOrder,line:KitchenLine){
    if(!db||!canManage)return;
    try{
      const current=(await listLocalRecords(db,"order")).find(r=>r.id===order.id);
      if(!current||!next[line.kitchenStatus])throw new Error("Transition de préparation indisponible.");
      const data=current.data&&typeof current.data==="object"&&!Array.isArray(current.data)?current.data as Record<string,unknown>:{};
      const nextStatus=next[line.kitchenStatus]!;
      const lines=Array.isArray(data.lines)?data.lines.map(item=>{
        if(!item||typeof item!=="object"||Array.isArray(item))return item;
        const candidate=item as Record<string,unknown>;
        return candidate.id===line.id?{...candidate,kitchenStatus:nextStatus,kitchenVersion:line.kitchenVersion+1}:candidate;
      }):[];
      await enqueueLocalMutation(db,commerceId,{entity:"order",entityId:order.id,operation:"update",baseVersion:current.serverVersion,
        expectedLocalVersion:current.version,payload:{...data,lines,kitchenLineId:line.id,kitchenStatus:nextStatus}});
      await refresh(db);
      if(navigator.onLine)await sync(db);else setMessage("Action enregistrée hors ligne ; elle sera synchronisée à la reconnexion.");
    }catch(cause){setError(cause instanceof Error?cause.message:"Action cuisine impossible.");}
  }
  return <section className="kitchen-management">
    <div className="catalogue-status"><span className={"status-dot"+(online?" status-dot--online":"")}/>{online?"En ligne":"Hors ligne"} · {pending} action(s) en attente · {conflicts} conflit(s)
      <button className="button button--secondary" type="button" disabled={!online||syncing} onClick={()=>db&&void sync(db)}>{syncing?"Synchronisation…":"Synchroniser"}</button>
    </div>
    {error?<p className="form-error" role="alert">{error}</p>:null}{message?<p className="form-hint" role="status">{message}</p>:null}
    {conflicts>0?<p className="form-error" role="alert">Des actions nécessitent une vérification après conflit entre appareils.</p>:null}
    {orders.length===0?<section className="workspace-card"><p>Aucune commande en attente de préparation.</p></section>:orders.map(order=><article className="workspace-card kitchen-order" key={order.id}>
      <header><div><strong>{order.orderNumber}</strong><p>{order.tableLabel?("Table "+order.tableLabel+(order.areaName?" · "+order.areaName:"")):order.guestName??"Commande"} · {new Date(order.createdAt).toLocaleTimeString("fr-FR",{hour:"2-digit",minute:"2-digit"})}</p></div>
        <span>{kitchenOrderLabel(order)}</span></header>
      {order.note?<p className="form-hint">Note : {order.note}</p>:null}
      <div className="kitchen-lines">{order.lines.map(line=><div className="kitchen-line" key={line.id}>
        <div><strong>{line.productName} × {line.quantity}</strong><span>{labels[line.kitchenStatus]??line.kitchenStatus}</span>{line.note?<small>Remarque : {line.note}</small>:null}</div>
        {canManage&&next[line.kitchenStatus]?<button className="button button--primary" type="button" onClick={()=>void advance(order,line)}>{({ACCEPTED:"Accepter",PREPARING:"Commencer",READY:"Marquer prêt",SERVED:"Marquer servi"} as Record<string,string>)[next[line.kitchenStatus]]}</button>:null}
      </div>)}</div>
    </article>)}
  </section>;
}
