import "server-only";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { Prisma, DiningTableStatus } from "@prisma/client";
import type { SyncMutation } from "../sync/protocol";
import type { JsonValue } from "../offline/types";
import { hasPermission, type Permission } from "../auth/permissions";
import { prisma } from "../server/prisma";

export type DiningActor = { userId: string; commerceId: string; membershipId: string };
export class DiningError extends Error {
  constructor(message: string, public readonly code: "FORBIDDEN"|"INVALID"|"CONFLICT"|"NOT_FOUND"|"CONFIGURATION"|"DEPENDENCY_MISSING" = "INVALID") { super(message); this.name = "DiningError"; }
}
const statuses = new Set(Object.values(DiningTableStatus));
function object(value: JsonValue): Record<string, JsonValue> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new DiningError("Données de salle ou de table invalides.");
  return value as Record<string, JsonValue>;
}
function text(v: JsonValue|undefined, field:string, max:number, optional=false): string|null {
  if ((v===undefined||v===null||v==="")&&optional) return null;
  if(typeof v!=="string"||!v.trim()||v.trim().length>max) throw new DiningError("Champ invalide : "+field+".");
  return v.trim();
}
function integer(v:JsonValue|undefined,field:string,min:number,max:number, fallback:number):number {
  if(v===undefined)return fallback;
  if(typeof v!=="number"||!Number.isInteger(v)||v<min||v>max)throw new DiningError("Valeur invalide : "+field+".");
  return v;
}
function secret(){const v=process.env.SYNC_CURSOR_SECRET;if(!v||Buffer.byteLength(v)<32)throw new DiningError("SYNC_CURSOR_SECRET doit contenir au moins 32 octets.","CONFIGURATION");return v;}
function makeCursor(commerceId:string,seq:bigint){const n=seq.toString();return n+"."+createHmac("sha256",secret()).update(commerceId+":"+n).digest("base64url");}
function readCursor(commerceId:string,value:string|null){if(!value)return BigInt(0);const [n,sig,extra]=value.split(".");if(extra!==undefined||!/^[0-9]{1,20}$/.test(n??"")||!sig||value.length>256)throw new DiningError("Curseur invalide.");const expected=createHmac("sha256",secret()).update(commerceId+":"+n).digest();const actual=Buffer.from(sig,"base64url");if(actual.length!==expected.length||!timingSafeEqual(actual,expected))throw new DiningError("Curseur invalide.");return BigInt(n);}
async function authorize(tx:Prisma.TransactionClient,actor:DiningActor,permission:Permission){const m=await tx.membership.findFirst({where:{id:actor.membershipId,userId:actor.userId,commerceId:actor.commerceId,active:true,user:{disabledAt:null},commerce:{status:"ACTIVE"}},select:{role:true}});if(!m||!hasPermission(m.role,permission))throw new DiningError("Permission insuffisante.","FORBIDDEN");}
function areaSnapshot(a:{id:string;name:string;description:string|null;sortOrder:number;isActive:boolean;version:number;updatedAt:Date}){return{id:a.id,name:a.name,description:a.description,sortOrder:a.sortOrder,isActive:a.isActive,version:a.version,updatedAt:a.updatedAt.toISOString()};}
function tableSnapshot(t:{id:string;areaId:string;label:string;capacity:number;status:DiningTableStatus;sortOrder:number;version:number;updatedAt:Date}){return{id:t.id,areaId:t.areaId,label:t.label,capacity:t.capacity,status:t.status,sortOrder:t.sortOrder,version:t.version,updatedAt:t.updatedAt.toISOString()};}
export async function listDining(actor:DiningActor){
 const m=await prisma.membership.findFirst({where:{id:actor.membershipId,userId:actor.userId,commerceId:actor.commerceId,active:true,user:{disabledAt:null},commerce:{status:"ACTIVE"}},select:{role:true}});
 if(!m||!hasPermission(m.role,"dining.read"))throw new DiningError("Permission insuffisante.","FORBIDDEN");
 const areas=await prisma.diningArea.findMany({where:{commerceId:actor.commerceId,deletedAt:null},include:{tables:{where:{deletedAt:null},orderBy:[{sortOrder:"asc"},{label:"asc"}]}},orderBy:[{sortOrder:"asc"},{name:"asc"}]});
 return areas.map(a=>({...areaSnapshot(a),tables:a.tables.map(tableSnapshot)}));
}
export async function applyDiningMutation(actor:DiningActor,deviceId:string,m:SyncMutation){
 if(m.entity!=="dining-area"&&m.entity!=="dining-table")throw new DiningError("Entité salle/table attendue.");
 const entity=m.entity==="dining-area"?"area":"table";
 const hash=createHash("sha256").update(JSON.stringify({entity:m.entity,entityId:m.entityId,operation:m.operation,payload:m.payload,baseVersion:m.baseVersion,localVersion:m.localVersion})).digest("hex");
 return prisma.$transaction(async tx=>{
  await tx.$queryRawUnsafe('SELECT "id" FROM "commerces" WHERE "id" = $1 FOR UPDATE',actor.commerceId);
  const prior=await tx.diningMutation.findUnique({where:{commerceId_idempotencyKey:{commerceId:actor.commerceId,idempotencyKey:m.idempotencyKey}}});
  if(prior){if(prior.payloadHash!==hash)throw new DiningError("Clé d’idempotence réutilisée avec un contenu différent.","CONFLICT");return{...(prior.response as Prisma.JsonObject),status:"duplicate" as const};}
  await authorize(tx,actor,m.operation==="create"?"dining.manage":m.operation==="delete"?"dining.manage":"dining.manage");
  let version=1, deleted=false, data:Record<string,unknown>;
  if(entity==="area"){
   let row;
   if(m.operation==="create"){
    if(m.baseVersion!==null&&m.baseVersion!==0)throw new DiningError("Version initiale invalide.");
    const v=object(m.payload!);const name=text(v.name,"nom",100)!;const description=text(v.description,"description",500,true);
    row=await tx.diningArea.create({data:{id:m.entityId,commerceId:actor.commerceId,name,description,sortOrder:integer(v.sortOrder,"ordre",0,100000,0)}});
   }else{
    const current=await tx.diningArea.findFirst({where:{id:m.entityId,commerceId:actor.commerceId,deletedAt:null}});
    if(!current)throw new DiningError("Salle introuvable.","NOT_FOUND");
    if(m.baseVersion!==current.version)return{idempotencyKey:m.idempotencyKey,status:"conflict" as const,serverVersion:current.version,current:{deleted:false,data:areaSnapshot(current) as unknown as JsonValue}};
    if(m.operation==="delete"){
     const active=await tx.diningTable.count({where:{commerceId:actor.commerceId,areaId:current.id,deletedAt:null}});
     if(active)throw new DiningError("Archivez d’abord les tables de cette salle.","DEPENDENCY_MISSING");
     row=await tx.diningArea.update({where:{id:current.id},data:{isActive:false,deletedAt:new Date(),version:{increment:1}}});
    }else{
     const v=object(m.payload!);row=await tx.diningArea.update({where:{id:current.id},data:{name:text(v.name,"nom",100)!,description:text(v.description,"description",500,true),sortOrder:integer(v.sortOrder,"ordre",0,100000,current.sortOrder),isActive:v.isActive===undefined?current.isActive:v.isActive===true,version:{increment:1}}});
    }
   }
   version=row.version;deleted=row.deletedAt!==null;data=areaSnapshot(row);
  }else{
   let row;
   if(m.operation==="create"){
    if(m.baseVersion!==null&&m.baseVersion!==0)throw new DiningError("Version initiale invalide.");
    const v=object(m.payload!);const areaId=text(v.areaId,"salle",128)!;const area=await tx.diningArea.findFirst({where:{id:areaId,commerceId:actor.commerceId,deletedAt:null,isActive:true}});
    if(!area)throw new DiningError("La salle sélectionnée est indisponible.","DEPENDENCY_MISSING");
    row=await tx.diningTable.create({data:{id:m.entityId,commerceId:actor.commerceId,areaId,label:text(v.label,"nom de table",40)!,capacity:integer(v.capacity,"capacité",1,100,2),sortOrder:integer(v.sortOrder,"ordre",0,100000,0)}});
   }else{
    const current=await tx.diningTable.findFirst({where:{id:m.entityId,commerceId:actor.commerceId,deletedAt:null}});
    if(!current)throw new DiningError("Table introuvable.","NOT_FOUND");
    if(m.baseVersion!==current.version)return{idempotencyKey:m.idempotencyKey,status:"conflict" as const,serverVersion:current.version,current:{deleted:false,data:tableSnapshot(current) as unknown as JsonValue}};
    if(m.operation==="delete")row=await tx.diningTable.update({where:{id:current.id},data:{deletedAt:new Date(),version:{increment:1}}});
    else{
     const v=object(m.payload!);const areaId=v.areaId===undefined?current.areaId:text(v.areaId,"salle",128)!;
     if(areaId!==current.areaId){const area=await tx.diningArea.findFirst({where:{id:areaId,commerceId:actor.commerceId,deletedAt:null,isActive:true}});if(!area)throw new DiningError("La salle sélectionnée est indisponible.","DEPENDENCY_MISSING");}
     const status=v.status===undefined?current.status:v.status;
     if(typeof status!=="string"||!statuses.has(status as DiningTableStatus))throw new DiningError("État de table invalide.");
     row=await tx.diningTable.update({where:{id:current.id},data:{areaId,label:text(v.label,"nom de table",40)!,capacity:integer(v.capacity,"capacité",1,100,current.capacity),sortOrder:integer(v.sortOrder,"ordre",0,100000,current.sortOrder),status:status as DiningTableStatus,version:{increment:1}}});
    }
   }
   version=row.version;deleted=row.deletedAt!==null;data=tableSnapshot(row);
  }
  const change=await tx.diningChange.create({data:{commerceId:actor.commerceId,entity:m.entity,entityId:m.entityId,serverVersion:version,deleted,data:deleted?Prisma.JsonNull:data as Prisma.InputJsonValue}});
  const response={idempotencyKey:m.idempotencyKey,status:"applied" as const,serverVersion:version,changeCursor:change.sequence.toString()};
  await tx.diningMutation.create({data:{commerceId:actor.commerceId,idempotencyKey:m.idempotencyKey,deviceId,payloadHash:hash,response}});
  await tx.auditLog.create({data:{commerceId:actor.commerceId,actorId:actor.userId,action:"dining."+entity+"."+m.operation,entityType:"dining_"+entity,entityId:m.entityId,metadata:{version,deleted}}});
  return response;
 },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable});
}
export async function pullDiningChanges(actor:DiningActor,rawCursor:string|null,limit=100){
 const m=await prisma.membership.findFirst({where:{id:actor.membershipId,userId:actor.userId,commerceId:actor.commerceId,active:true,user:{disabledAt:null},commerce:{status:"ACTIVE"}},select:{role:true}});
 if(!m||!hasPermission(m.role,"dining.read"))throw new DiningError("Permission insuffisante.","FORBIDDEN");
 if(!Number.isInteger(limit)||limit<1||limit>200)throw new DiningError("Limite invalide.");
 const after=readCursor(actor.commerceId,rawCursor);
 const rows=await prisma.diningChange.findMany({where:{commerceId:actor.commerceId,sequence:{gt:after}},orderBy:{sequence:"asc"},take:limit+1});
 const hasMore=rows.length>limit;const page=rows.slice(0,limit);const last=page.length?page[page.length-1]!.sequence:after;
 return{protocolVersion:1 as const,changes:page.map(r=>({changeCursor:makeCursor(actor.commerceId,r.sequence),entity:r.entity as "dining-area"|"dining-table",entityId:r.entityId,serverVersion:r.serverVersion,deleted:r.deleted,data:r.data as JsonValue|null})),nextCursor:makeCursor(actor.commerceId,last),hasMore};
}
