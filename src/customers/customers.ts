import "server-only";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { Prisma } from "@prisma/client";
import type { SyncMutation } from "../sync/protocol";
import type { JsonValue } from "../offline/types";
import { hasPermission, type Permission } from "../auth/permissions";
import { prisma } from "../server/prisma";

export type CustomerActor = { userId: string; commerceId: string; membershipId: string };
export class CustomerSyncError extends Error {
  constructor(message: string, public readonly code: "FORBIDDEN" | "INVALID" | "CONFLICT" | "NOT_FOUND" | "CONFIGURATION" = "INVALID") { super(message); this.name = "CustomerSyncError"; }
}
type CustomerInput = { name: string; email: string | null; phone: string | null; address: string | null; taxId: string | null; notes: string | null; status: "ACTIVE" | "ARCHIVED" };
function customerInput(payload: JsonValue): CustomerInput {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new CustomerSyncError("Fiche client invalide.");
  const v = payload as Record<string, JsonValue>;
  const field = (key: string, max: number): string | null | undefined => {
    const value = v[key];
    if (value === null || value === undefined || value === "") return null;
    if (typeof value !== "string") return undefined;
    const normalized = value.trim();
    return normalized.length <= max ? normalized : undefined;
  };
  const name = field("name", 160);
  const email = field("email", 254);
  const phone = field("phone", 40);
  const address = field("address", 500);
  const taxId = field("taxId", 80);
  const notes = field("notes", 2000);
  const status = v.status === undefined ? "ACTIVE" : v.status;
  if (!name || name.length === 0 || email === undefined || phone === undefined || address === undefined || taxId === undefined || notes === undefined ||
    (email !== null && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) || (status !== "ACTIVE" && status !== "ARCHIVED")) {
    throw new CustomerSyncError("Les coordonnées du client sont invalides.");
  }
  return { name, email, phone, address, taxId, notes, status };
}
function snapshot(c: { id:string; name:string; email:string|null; phone:string|null; address:string|null; taxId:string|null; notes:string|null; status:string; version:number; updatedAt:Date }) {
  return { id:c.id, name:c.name, email:c.email, phone:c.phone, address:c.address, taxId:c.taxId, notes:c.notes, status:c.status, version:c.version, updatedAt:c.updatedAt.toISOString() };
}
async function authorize(tx: Prisma.TransactionClient, actor: CustomerActor, permission: Permission) {
  const membership = await tx.membership.findFirst({ where: { id:actor.membershipId,userId:actor.userId,commerceId:actor.commerceId,active:true,user:{disabledAt:null},commerce:{status:"ACTIVE"} }, select:{role:true} });
  if (!membership || !hasPermission(membership.role, permission)) throw new CustomerSyncError("Permission insuffisante.","FORBIDDEN");
}
function secret() {
  const value=process.env.SYNC_CURSOR_SECRET;
  if (!value || Buffer.byteLength(value)<32) throw new CustomerSyncError("SYNC_CURSOR_SECRET doit contenir au moins 32 octets.","CONFIGURATION");
  return value;
}
function cursor(commerceId:string, seq:bigint) {
  const value=seq.toString(); const sig=createHmac("sha256",secret()).update(commerceId+":"+value).digest("base64url"); return value+"."+sig;
}
function readCursor(commerceId:string, value:string|null):bigint {
  if (!value) return BigInt(0);
  const [seq,sig,extra]=value.split(".");
  if(extra!==undefined || !/^\d{1,20}$/.test(seq??"") || !sig) throw new CustomerSyncError("Curseur invalide.");
  const expected=createHmac("sha256",secret()).update(commerceId+":"+seq).digest();
  const actual=Buffer.from(sig,"base64url");
  if(actual.length!==expected.length || !timingSafeEqual(actual,expected)) throw new CustomerSyncError("Curseur invalide.");
  return BigInt(seq);
}
export async function listCommerceCustomers(actor:CustomerActor) {
  const membership=await prisma.membership.findFirst({where:{id:actor.membershipId,userId:actor.userId,commerceId:actor.commerceId,active:true,user:{disabledAt:null},commerce:{status:"ACTIVE"}},select:{role:true}});
  if(!membership || !hasPermission(membership.role,"customers.read")) throw new CustomerSyncError("Permission insuffisante.","FORBIDDEN");
  return prisma.customer.findMany({where:{commerceId:actor.commerceId,deletedAt:null},orderBy:[{name:"asc"},{id:"asc"}]});
}
export async function applyCustomerMutation(actor:CustomerActor,deviceId:string,m:SyncMutation) {
  if(m.entity!=="customer") throw new CustomerSyncError("Entité client attendue.");
  const payloadHash=createHash("sha256").update(JSON.stringify({entity:m.entity,entityId:m.entityId,operation:m.operation,payload:m.payload,baseVersion:m.baseVersion,localVersion:m.localVersion})).digest("hex");
  return prisma.$transaction(async tx=>{
    await tx.$queryRawUnsafe('SELECT "id" FROM "commerces" WHERE "id" = $1 FOR UPDATE',actor.commerceId);
    const prior=await tx.customerMutation.findUnique({where:{commerceId_idempotencyKey:{commerceId:actor.commerceId,idempotencyKey:m.idempotencyKey}}});
    if(prior) {
      if(prior.payloadHash!==payloadHash) throw new CustomerSyncError("Clé d’idempotence réutilisée avec un contenu différent.","CONFLICT");
      return {...(prior.response as Prisma.JsonObject),status:"duplicate" as const};
    }
    const permission:Permission=m.operation==="create"?"customers.create":m.operation==="delete"?"customers.archive":"customers.update";
    await authorize(tx,actor,permission);
    let customer;
    if(m.operation==="create") {
      if(m.baseVersion!==null && m.baseVersion!==0) throw new CustomerSyncError("Version initiale invalide.");
      const input=customerInput(m.payload!);
      if(await tx.customer.findFirst({where:{id:m.entityId,commerceId:actor.commerceId}})) throw new CustomerSyncError("Client déjà existant.","CONFLICT");
      customer=await tx.customer.create({data:{id:m.entityId,commerceId:actor.commerceId,...input,version:1}});
    } else {
      const current=await tx.customer.findFirst({where:{id:m.entityId,commerceId:actor.commerceId,deletedAt:null}});
      if(!current) throw new CustomerSyncError("Client introuvable.","NOT_FOUND");
      if(m.baseVersion===null || m.baseVersion!==current.version) return {idempotencyKey:m.idempotencyKey,status:"conflict" as const,serverVersion:current.version,current:{deleted:false,data:snapshot(current) as unknown as JsonValue}};
      if(m.operation==="delete") customer=await tx.customer.update({where:{id:current.id},data:{status:"ARCHIVED",deletedAt:new Date(),version:{increment:1}}});
      else {
        const input=customerInput(m.payload!);
        if(input.status==="ARCHIVED") await authorize(tx,actor,"customers.archive");
        customer=await tx.customer.update({where:{id:current.id},data:{...input,version:{increment:1}}});
      }
    }
    const deleted=customer.deletedAt!==null;
    const change=await tx.customerChange.create({data:{commerceId:actor.commerceId,customerId:customer.id,serverVersion:customer.version,deleted,data:deleted?Prisma.JsonNull:snapshot(customer)}});
    const response={idempotencyKey:m.idempotencyKey,status:"applied" as const,serverVersion:customer.version,changeCursor:change.sequence.toString()};
    await tx.customerMutation.create({data:{commerceId:actor.commerceId,idempotencyKey:m.idempotencyKey,deviceId,payloadHash,response}});
    await tx.auditLog.create({data:{commerceId:actor.commerceId,actorId:actor.userId,action:"customer."+m.operation,entityType:"customer",entityId:customer.id,metadata:{name:customer.name,version:customer.version}}});
    return response;
  },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable});
}
export async function pullCommerceCustomerChanges(actor:CustomerActor,rawCursor:string|null,limit=100) {
  const membership=await prisma.membership.findFirst({where:{id:actor.membershipId,userId:actor.userId,commerceId:actor.commerceId,active:true,user:{disabledAt:null},commerce:{status:"ACTIVE"}},select:{role:true}});
  if(!membership || !hasPermission(membership.role,"customers.read")) throw new CustomerSyncError("Permission insuffisante.","FORBIDDEN");
  if(!Number.isInteger(limit)||limit<1||limit>200) throw new CustomerSyncError("Limite invalide.");
  const after=readCursor(actor.commerceId,rawCursor);
  const rows=await prisma.customerChange.findMany({where:{commerceId:actor.commerceId,sequence:{gt:after}},orderBy:{sequence:"asc"},take:limit+1});
  const hasMore=rows.length>limit; const page=rows.slice(0,limit); const last=page.length?page[page.length-1]!.sequence:after;
  return {protocolVersion:1 as const,changes:page.map(row=>({changeCursor:cursor(actor.commerceId,row.sequence),entity:"customer" as const,entityId:row.customerId,serverVersion:row.serverVersion,deleted:row.deleted,data:row.data as JsonValue|null})),nextCursor:cursor(actor.commerceId,last),hasMore};
}
