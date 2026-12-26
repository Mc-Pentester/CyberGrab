import "server-only";

import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "../server/prisma";
import { hasPermission } from "../auth/permissions";
import type { DiningActor } from "./dining";
import { resolveDiningTableQrContext } from "./table-qr";

export class DiningGuestError extends Error {
  constructor(message: string, public readonly code: "INVALID"|"NOT_FOUND"|"CONFLICT"|"CONFIGURATION"|"CLOSED" = "INVALID") {
    super(message); this.name = "DiningGuestError";
  }
}
type VisitPayload = { commerceId: string; tableId: string; visitId: string };
function secret(): Buffer {
  const value=process.env.SYNC_CURSOR_SECRET;
  if(!value||Buffer.byteLength(value)<32) throw new DiningGuestError("Configuration de sécurité indisponible.","CONFIGURATION");
  return Buffer.from(value);
}
function sign(body:string):Buffer {
  return createHmac("sha256",secret()).update("cybergrab:dining-visit:v1:"+body).digest();
}
function issueVisitToken(payload:VisitPayload):string {
  const body=Buffer.from(JSON.stringify(payload)).toString("base64url");
  return body+"."+sign(body).toString("base64url");
}
function parseVisitToken(token:string):VisitPayload {
  if(typeof token!=="string"||token.length>2048) throw new DiningGuestError("Session de table invalide.");
  const [body,sig,extra]=token.split(".");
  if(!body||!sig||extra!==undefined) throw new DiningGuestError("Session de table invalide.");
  const expected=sign(body),actual=Buffer.from(sig,"base64url");
  if(actual.length!==expected.length||!timingSafeEqual(actual,expected)) throw new DiningGuestError("Session de table invalide.");
  let value:unknown;
  try { value=JSON.parse(Buffer.from(body,"base64url").toString("utf8")); } catch { throw new DiningGuestError("Session de table invalide."); }
  if(!value||typeof value!=="object"||Array.isArray(value)) throw new DiningGuestError("Session de table invalide.");
  const p=value as Record<string,unknown>;
  if(typeof p.commerceId!=="string"||typeof p.tableId!=="string"||typeof p.visitId!=="string") throw new DiningGuestError("Session de table invalide.");
  return {commerceId:p.commerceId,tableId:p.tableId,visitId:p.visitId};
}
async function activeVisit(token:string) {
  const p=parseVisitToken(token);
  const visit=await prisma.diningVisit.findFirst({where:{id:p.visitId,commerceId:p.commerceId,tableId:p.tableId,status:"OPEN",
    table:{deletedAt:null,area:{deletedAt:null,isActive:true}},commerce:{status:"ACTIVE"}},
    include:{table:{select:{label:true,area:{select:{name:true}}},},commerce:{select:{name:true}}}});
  if(!visit) throw new DiningGuestError("Cette session de table est terminée ou indisponible.","CLOSED");
  return visit;
}
export async function openDiningVisit(qrToken:string) {
  const table=await resolveDiningTableQrContext(qrToken);
  const visit=await prisma.$transaction(async tx=>{
    await tx.$queryRawUnsafe('SELECT "id" FROM "commerces" WHERE "id" = $1 FOR UPDATE',table.commerceId);
    const current=await tx.diningTable.findFirst({where:{id:table.tableId,commerceId:table.commerceId,deletedAt:null,qrVersion:table.qrVersion,
      area:{deletedAt:null,isActive:true},commerce:{status:"ACTIVE"}}});
    if(!current) throw new DiningGuestError("QR code ou table indisponible.","NOT_FOUND");
    const open=await tx.diningVisit.findFirst({where:{commerceId:table.commerceId,tableId:table.tableId,status:"OPEN"}});
    if(open) {
      const [orderCount,activeOrderCount,activeRequestCount]=await Promise.all([
        tx.order.count({where:{commerceId:table.commerceId,diningVisitId:open.id,deletedAt:null}}),
        tx.order.count({where:{commerceId:table.commerceId,diningVisitId:open.id,deletedAt:null,status:{notIn:["COMPLETED","CANCELLED"]}}}),
        tx.diningServiceRequest.count({where:{commerceId:table.commerceId,diningVisitId:open.id,status:{in:["OPEN","ACKNOWLEDGED"]}}})
      ]);
      // Keep empty visits reusable; close only after all orders and service requests finish.
      if(orderCount===0 || activeOrderCount>0 || activeRequestCount>0) return open;
      await tx.diningVisit.update({where:{id:open.id},data:{status:"CLOSED",closedAt:new Date()}});
    }
    return tx.diningVisit.create({data:{id:randomUUID(),commerceId:table.commerceId,tableId:table.tableId}});
  },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable});
  return {visitToken:issueVisitToken({commerceId:visit.commerceId,tableId:visit.tableId,visitId:visit.id}),
    commerceName:table.commerceName,areaName:table.areaName,tableLabel:table.tableLabel};
}
export async function getDiningGuestMenu(token:string) {
  const visit=await activeVisit(token);
  const products=await prisma.product.findMany({where:{commerceId:visit.commerceId,status:"ACTIVE",deletedAt:null},
    orderBy:[{category:"asc"},{name:"asc"}],select:{id:true,name:true,description:true,category:true,price:true,currencyCode:true,unit:true}});
  const orders=await prisma.order.findMany({where:{commerceId:visit.commerceId,diningVisitId:visit.id,deletedAt:null,status:{not:"CANCELLED"}},
    include:{lines:{orderBy:{createdAt:"asc"}}},orderBy:{createdAt:"asc"}});
  return {table:{commerceName:visit.commerce.name,areaName:visit.table.area.name,tableLabel:visit.table.label},
    products:products.map(p=>({...p,price:p.price.toFixed(2)})),
    orders:orders.map(o=>({id:o.id,orderNumber:o.orderNumber,guestName:o.guestName,status:o.status,total:o.total.toFixed(2),currencyCode:o.currencyCode,
      lines:o.lines.map(l=>({id:l.id,productName:l.productName,quantity:l.quantity.toFixed(3),note:l.note}))}))};
}
type GuestLine={productId:string;quantity:string;note:string|null};
function parseLines(value:unknown):GuestLine[] {
  if(!Array.isArray(value)||value.length<1||value.length>50) throw new DiningGuestError("Ajoutez entre 1 et 50 articles.");
  return value.map(v=>{
    if(!v||typeof v!=="object"||Array.isArray(v)) throw new DiningGuestError("Ligne de commande invalide.");
    const x=v as Record<string,unknown>, productId=typeof x.productId==="string"?x.productId.trim():"";
    const quantity=typeof x.quantity==="string"?x.quantity:typeof x.quantity==="number"?String(x.quantity):"";
    const note=x.note===null||x.note===undefined||x.note===""?null:typeof x.note==="string"?x.note.trim():undefined;
    if(!productId||productId.length>128||!/^\d{1,3}(?:\.\d{1,3})?$/.test(quantity)||new Prisma.Decimal(quantity).lte(0)||note===undefined||(note?.length??0)>500)
      throw new DiningGuestError("Quantité, article ou remarque invalide.");
    return {productId,quantity,note};
  });
}
export async function submitDiningGuestOrder(token:string,input:{idempotencyKey:string;guestName:string|null;note:string|null;lines:unknown;orderId?:string|null}) {
  const visit=await activeVisit(token);
  if(!/^[\w-]{16,128}$/.test(input.idempotencyKey)) throw new DiningGuestError("Clé d’envoi invalide.");
  const guestName=input.guestName?.trim()||null,note=input.note?.trim()||null;
  if((guestName?.length??0)>80||(note?.length??0)>1000) throw new DiningGuestError("Nom ou remarque trop long.");
  const lines=parseLines(input.lines);
  const hash=createHash("sha256").update(JSON.stringify({visitId:visit.id,guestName,note,lines,orderId:input.orderId??null})).digest("hex");
  return prisma.$transaction(async tx=>{
    await tx.$queryRawUnsafe('SELECT "id" FROM "commerces" WHERE "id" = $1 FOR UPDATE',visit.commerceId);
    const prior=await tx.diningGuestMutation.findUnique({where:{commerceId_idempotencyKey:{commerceId:visit.commerceId,idempotencyKey:input.idempotencyKey}}});
    if(prior){if(prior.payloadHash!==hash)throw new DiningGuestError("Clé d’envoi déjà utilisée avec un autre contenu.","CONFLICT");return prior.response;}
    const currentVisit=await tx.diningVisit.findFirst({where:{id:visit.id,commerceId:visit.commerceId,status:"OPEN"}});
    if(!currentVisit)throw new DiningGuestError("La session de table est terminée.","CLOSED");
    const products=await tx.product.findMany({where:{commerceId:visit.commerceId,id:{in:[...new Set(lines.map(l=>l.productId))]},status:"ACTIVE",deletedAt:null}});
    if(products.length!==new Set(lines.map(l=>l.productId)).size)throw new DiningGuestError("Un article n’est plus disponible.","NOT_FOUND");
    const currencies=new Set(products.map(p=>p.currencyCode));
    if(currencies.size!==1)throw new DiningGuestError("Tous les articles doivent utiliser la même devise.");
    const byId=new Map(products.map(p=>[p.id,p]));
    const rows=lines.map(line=>{const p=byId.get(line.productId)!;const qty=new Prisma.Decimal(line.quantity);const total=p.price.mul(qty).toDecimalPlaces(2,Prisma.Decimal.ROUND_HALF_UP);
      return {id:randomUUID().replace(/-/g,""),commerceId:visit.commerceId,productId:p.id,productName:p.name,sku:p.sku,quantity:qty,unit:p.unit,unitPrice:p.price,lineTotal:total,note:line.note};});
    const added=rows.reduce((s,l)=>s.add(l.lineTotal),new Prisma.Decimal(0)).toDecimalPlaces(2);
    let order;
    if(input.orderId){
      const existing=await tx.order.findFirst({where:{id:input.orderId,commerceId:visit.commerceId,diningVisitId:visit.id,deletedAt:null,status:{in:["DRAFT","CONFIRMED"]}}});
      if(!existing)throw new DiningGuestError("Cette commande ne peut plus recevoir d’articles.","CONFLICT");
      if(existing.currencyCode!==[...currencies][0])throw new DiningGuestError("La devise des nouveaux articles doit correspondre à celle de la commande.","CONFLICT");
      await tx.orderLine.createMany({data:rows.map(l=>({...l,orderId:existing.id}))});
      order=await tx.order.update({where:{id:existing.id},data:{subtotal:{increment:added},total:{increment:added},version:{increment:1}},include:{lines:true}});
    } else {
      const created=await tx.order.create({data:{id:randomUUID(),commerceId:visit.commerceId,orderNumber:"CG-"+Date.now().toString(36).toUpperCase()+"-"+randomUUID().slice(0,6).toUpperCase(),
        status:"CONFIRMED",fulfillmentType:"DINE_IN",note,guestName,tableId:visit.tableId,diningVisitId:visit.id,currencyCode:[...currencies][0]!,
        subtotal:added,total:added,createdBy:"guest:"+visit.id,version:1}});
      await tx.orderLine.createMany({data:rows.map(l=>({...l,orderId:created.id}))});
      order=await tx.order.findUniqueOrThrow({where:{id:created.id},include:{lines:true}});
    }
    const snapshot={id:order.id,orderNumber:order.orderNumber,status:order.status,guestName:order.guestName,total:order.total.toFixed(2),currencyCode:order.currencyCode,
      version:order.version,tableId:order.tableId,diningVisitId:order.diningVisitId,tableLabel:visit.table.label,areaName:visit.table.area.name,lines:order.lines.map(l=>({id:l.id,productId:l.productId,productName:l.productName,quantity:l.quantity.toFixed(3),note:l.note,unitPrice:l.unitPrice.toFixed(2),lineTotal:l.lineTotal.toFixed(2)}))};
    await tx.orderChange.create({data:{commerceId:visit.commerceId,orderId:order.id,serverVersion:order.version,data:snapshot}});
    const response={orderId:order.id,orderNumber:order.orderNumber,total:order.total.toFixed(2),currencyCode:order.currencyCode,status:order.status,version:order.version};
    await tx.diningGuestMutation.create({data:{commerceId:visit.commerceId,idempotencyKey:input.idempotencyKey,payloadHash:hash,response}});
    await tx.auditLog.create({data:{commerceId:visit.commerceId,actorId:null,action:input.orderId?"dining.guest_order.add_items":"dining.guest_order.create",
      entityType:"order",entityId:order.id,metadata:{tableId:visit.tableId,visitId:visit.id,orderNumber:order.orderNumber,guestName}}});
    return response;
  },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable});
}
export async function createDiningServiceRequest(token:string,input:{idempotencyKey:string;type:"WAITER"|"BILL";guestName:string|null}) {
  const visit=await activeVisit(token);
  if(!/^[\w-]{16,128}$/.test(input.idempotencyKey)||!["WAITER","BILL"].includes(input.type))throw new DiningGuestError("Demande invalide.");
  const guestName=input.guestName?.trim()||null;if((guestName?.length??0)>80)throw new DiningGuestError("Nom trop long.");
  return prisma.$transaction(async tx=>{
    // Serialize same-commerce requests so concurrent devices cannot create duplicates.
    await tx.$queryRawUnsafe('SELECT "id" FROM "commerces" WHERE "id" = $1 FOR UPDATE',visit.commerceId);
    const currentVisit=await tx.diningVisit.findFirst({where:{id:visit.id,commerceId:visit.commerceId,status:"OPEN"}});
    if(!currentVisit)throw new DiningGuestError("La session de table est terminée.","CLOSED");
    const prior=await tx.diningServiceRequest.findUnique({where:{commerceId_idempotencyKey:{commerceId:visit.commerceId,idempotencyKey:input.idempotencyKey}}});
    if(prior){if(prior.type!==input.type||prior.diningVisitId!==visit.id)throw new DiningGuestError("Clé de demande déjà utilisée.","CONFLICT");return {id:prior.id,status:prior.status};}
    const active=await tx.diningServiceRequest.findFirst({where:{commerceId:visit.commerceId,diningVisitId:visit.id,type:input.type,status:{in:["OPEN","ACKNOWLEDGED"]}}});
    if(active)return {id:active.id,status:active.status};
    const request=await tx.diningServiceRequest.create({data:{id:randomUUID(),commerceId:visit.commerceId,tableId:visit.tableId,diningVisitId:visit.id,
      type:input.type,guestName,idempotencyKey:input.idempotencyKey}});
    return {id:request.id,status:request.status};
  },{isolationLevel:Prisma.TransactionIsolationLevel.ReadCommitted});
}

export async function listDiningServiceRequests(actor:DiningActor) {
 const m=await prisma.membership.findFirst({where:{id:actor.membershipId,userId:actor.userId,commerceId:actor.commerceId,active:true,user:{disabledAt:null},commerce:{status:"ACTIVE"}},select:{role:true}});
 if(!m||!hasPermission(m.role,"dining.read"))throw new DiningGuestError("Permission insuffisante.","CONFLICT");
 const rows=await prisma.diningServiceRequest.findMany({where:{commerceId:actor.commerceId,status:{not:"RESOLVED"}},include:{table:{select:{label:true,area:{select:{name:true}}}}},orderBy:{createdAt:"asc"},take:100});
 return rows.map(r=>({id:r.id,type:r.type,status:r.status,guestName:r.guestName,createdAt:r.createdAt.toISOString(),tableLabel:r.table.label,areaName:r.table.area.name}));
}
export async function updateDiningServiceRequest(actor:DiningActor,id:string,status:"ACKNOWLEDGED"|"RESOLVED") {
 const m=await prisma.membership.findFirst({where:{id:actor.membershipId,userId:actor.userId,commerceId:actor.commerceId,active:true,user:{disabledAt:null},commerce:{status:"ACTIVE"}},select:{role:true}});
 if(!m||!hasPermission(m.role,"dining.manage"))throw new DiningGuestError("Permission insuffisante.","CONFLICT");
 return prisma.$transaction(async tx=>{
  const allowed:("OPEN"|"ACKNOWLEDGED")[]=status==="ACKNOWLEDGED"?["OPEN"]:["OPEN","ACKNOWLEDGED"];
  const changed=await tx.diningServiceRequest.updateMany({where:{id,commerceId:actor.commerceId,status:{in:allowed}},data:{status}});
  if(changed.count!==1){
   const exists=await tx.diningServiceRequest.findFirst({where:{id,commerceId:actor.commerceId},select:{id:true}});
   if(!exists)throw new DiningGuestError("Demande introuvable.","NOT_FOUND");
   throw new DiningGuestError("Cette demande a déjà été traitée ou modifiée.","CONFLICT");
  }
  const row=await tx.diningServiceRequest.findUniqueOrThrow({where:{id}});
  await tx.auditLog.create({data:{commerceId:actor.commerceId,actorId:actor.userId,action:"dining.service_request."+status.toLowerCase(),entityType:"dining_service_request",entityId:id,metadata:{type:row.type,tableId:row.tableId}}});
  return {id:row.id,status:row.status};
 });
}
