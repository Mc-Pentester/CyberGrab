import "server-only";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import test,{after} from "node:test";
import {applyCustomerMutation,listCommerceCustomers,pullCommerceCustomerChanges,CustomerSyncError} from "../../src/customers/customers";
import type {SyncMutation} from "../../src/sync/protocol";
import {prisma} from "../../src/server/prisma";
process.env.SYNC_CURSOR_SECRET="customer-test-secret-with-at-least-32-bytes";
const suffix=randomUUID();const commerceIds:string[]=[];const userIds:string[]=[];
async function setup(label:string){
 const commerce=await prisma.commerce.create({data:{name:label,slug:"customer-"+suffix.slice(0,8)+"-"+commerceIds.length}});commerceIds.push(commerce.id);
 const user=await prisma.user.create({data:{email:suffix+"-"+label.replace(/\s/g,"")+"@example.test",displayName:label,passwordHash:"test-only"} });userIds.push(user.id);
 const membership=await prisma.membership.create({data:{commerceId:commerce.id,userId:user.id,role:"OWNER"}});
 return {userId:user.id,commerceId:commerce.id,membershipId:membership.id};
}
function mutation(id:string,key:string):SyncMutation{return{idempotencyKey:key,entity:"customer",entityId:id,operation:"create",baseVersion:0,localVersion:1,payload:{name:"Client Test",email:"client@example.test",phone:"+50900000000",address:"Port-au-Prince",taxId:null,notes:null,status:"ACTIVE"}};}
after(async()=>{if(commerceIds.length)await prisma.commerce.deleteMany({where:{id:{in:commerceIds}}});if(userIds.length)await prisma.user.deleteMany({where:{id:{in:userIds}}});await prisma.$disconnect();});
test("crée un client, rejoue sans doublon et récupère le changement",async()=>{
 const actor=await setup("Clients sync");const m=mutation(randomUUID(),randomUUID());
 const first=await applyCustomerMutation(actor,"device-one",m);assert.equal(first.status,"applied");assert.equal(first.serverVersion,1);
 const replay=await applyCustomerMutation(actor,"device-one",m);assert.equal(replay.status,"duplicate");
 const page=await pullCommerceCustomerChanges(actor,null);assert.equal(page.changes.length,1);assert.equal(page.changes[0]?.entity,"customer");assert.equal(page.changes[0]?.entityId,m.entityId);
 const listed=await listCommerceCustomers(actor);assert.equal(listed.length,1);assert.equal(listed[0]?.name,"Client Test");
});
test("refuse une clé idempotente réutilisée avec un autre contenu et protège les versions",async()=>{
 const actor=await setup("Clients conflits");const m=mutation(randomUUID(),randomUUID());await applyCustomerMutation(actor,"device-one",m);
 const reused={...m,payload:{...(m.payload as Record<string,string|null>),name:"Autre client"}};
 await assert.rejects(applyCustomerMutation(actor,"device-one",reused),(e:unknown)=>e instanceof CustomerSyncError&&e.code==="CONFLICT");
 const update:SyncMutation={...m,idempotencyKey:randomUUID(),operation:"update",baseVersion:0,localVersion:2,payload:{...(m.payload as Record<string,string|null>),name:"Modification"}};
 const conflict=await applyCustomerMutation(actor,"device-one",update);assert.equal(conflict.status,"conflict");
});
test("les curseurs sont signés et isolés par commerce",async()=>{
 const a=await setup("Clients A"),b=await setup("Clients B");const c=(await pullCommerceCustomerChanges(b,null)).nextCursor;
 await assert.rejects(pullCommerceCustomerChanges(a,c),/Curseur invalide/);
});
test("une adhésion désactivée ne peut plus lire ni synchroniser les clients",async()=>{
 const actor=await setup("Clients accès");await prisma.membership.update({where:{id:actor.membershipId},data:{active:false}});
 await assert.rejects(listCommerceCustomers(actor),(e:unknown)=>e instanceof CustomerSyncError&&e.code==="FORBIDDEN");
 await assert.rejects(pullCommerceCustomerChanges(actor,null),(e:unknown)=>e instanceof CustomerSyncError&&e.code==="FORBIDDEN");
});
