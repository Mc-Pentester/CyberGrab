import "server-only";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import test,{after} from "node:test";
import {applyDiningMutation,listDining,pullDiningChanges,DiningError} from "../../src/dining/dining";
import {getDiningTableQr,rotateDiningTableQr,resolveDiningTableQr,DiningQrError} from "../../src/dining/table-qr";
import {openDiningVisit,getDiningGuestMenu,submitDiningGuestOrder,createDiningServiceRequest,listDiningServiceRequests,updateDiningServiceRequest,DiningGuestError} from "../../src/dining/guest-orders";
import type {JsonValue} from "../../src/offline/types";
import {applyOrderMutation,pullCommerceOrderChanges} from "../../src/orders/orders";
import {prisma} from "../../src/server/prisma";
process.env.SYNC_CURSOR_SECRET="dining-integration-test-secret-at-least-32-bytes";
const commerceIds:string[]=[],userIds:string[]=[];
async function setup(role:"OWNER"|"STAFF"="OWNER"){
 const suffix=randomUUID();const commerce=await prisma.commerce.create({data:{name:"Restaurant "+suffix.slice(0,8),slug:"dining-"+suffix}});commerceIds.push(commerce.id);
 const user=await prisma.user.create({data:{email:suffix+"@dining.test",displayName:"Test dining",passwordHash:"unused"}});userIds.push(user.id);
 const membership=await prisma.membership.create({data:{commerceId:commerce.id,userId:user.id,role}});
 return{actor:{userId:user.id,commerceId:commerce.id,membershipId:membership.id}};
}
after(async()=>{if(commerceIds.length)await prisma.commerce.deleteMany({where:{id:{in:commerceIds}}});if(userIds.length)await prisma.user.deleteMany({where:{id:{in:userIds}}});await prisma.$disconnect();});
function mutation(entity:"dining-area"|"dining-table",id:string,operation:"create"|"update"|"delete",baseVersion:number|null,payload:JsonValue|null,key=randomUUID()){
 return{idempotencyKey:key,entity,entityId:id,operation,baseVersion,localVersion:(baseVersion??0)+1,payload};
}
test("crée une salle et une table, déduplique la mutation et publie les changements",async()=>{
 const{actor}=await setup();const areaId=randomUUID(),tableId=randomUUID();const createArea=mutation("dining-area",areaId,"create",0,{name:"Terrasse"});
 const first=await applyDiningMutation(actor,"device-1",createArea);assert.equal(first.status,"applied");assert.equal(first.serverVersion,1);
 assert.equal((await applyDiningMutation(actor,"device-1",createArea)).status,"duplicate");
 const createTable=mutation("dining-table",tableId,"create",0,{areaId,label:"T1",capacity:4});
 assert.equal((await applyDiningMutation(actor,"device-1",createTable)).status,"applied");
 const areas=await listDining(actor);assert.equal(areas.length,1);assert.equal(areas[0]?.tables[0]?.label,"T1");
 const pull=await pullDiningChanges(actor,null,20);assert.deepEqual(pull.changes.map(x=>x.entity),["dining-area","dining-table"]);
});
test("refuse une table rattachée à une salle d'un autre commerce",async()=>{
 const first=await setup(),second=await setup();const areaId=randomUUID();
 await applyDiningMutation(second.actor,"device-1",mutation("dining-area",areaId,"create",0,{name:"Privée"}));
 await assert.rejects(applyDiningMutation(first.actor,"device-1",mutation("dining-table",randomUUID(),"create",0,{areaId,label:"T1",capacity:2})),(e:unknown)=>e instanceof DiningError&&e.code==="DEPENDENCY_MISSING");
});
test("détecte les versions obsolètes et empêche l'archivage d'une salle contenant des tables actives",async()=>{
 const{actor}=await setup();const areaId=randomUUID(),tableId=randomUUID();
 await applyDiningMutation(actor,"device-1",mutation("dining-area",areaId,"create",0,{name:"Salle"}));
 await applyDiningMutation(actor,"device-1",mutation("dining-table",tableId,"create",0,{areaId,label:"T1",capacity:2}));
 const stale=await applyDiningMutation(actor,"device-1",mutation("dining-area",areaId,"update",0,{name:"Ancien nom"}));assert.equal(stale.status,"conflict");
 await assert.rejects(applyDiningMutation(actor,"device-1",mutation("dining-area",areaId,"delete",1,null)),(e:unknown)=>e instanceof DiningError&&e.code==="DEPENDENCY_MISSING");
 await applyDiningMutation(actor,"device-1",mutation("dining-table",tableId,"delete",1,null));
 assert.equal((await applyDiningMutation(actor,"device-1",mutation("dining-area",areaId,"delete",1,null))).status,"applied");
});
test("le personnel peut lire mais ne peut pas modifier les salles et tables",async()=>{
 const{actor}=await setup("STAFF");await assert.rejects(applyDiningMutation(actor,"device-1",mutation("dining-area",randomUUID(),"create",0,{name:"Interdite"})),(e:unknown)=>e instanceof DiningError&&e.code==="FORBIDDEN");
});

test("modifie la capacité et l'état d'une table puis synchronise sa nouvelle version",async()=>{
 const{actor}=await setup();const areaId=randomUUID(),tableId=randomUUID();
 await applyDiningMutation(actor,"device-edit",mutation("dining-area",areaId,"create",0,{name:"Salle de test"}));
 await applyDiningMutation(actor,"device-edit",mutation("dining-table",tableId,"create",0,{areaId,label:"T-EDIT",capacity:2}));
 const update=await applyDiningMutation(actor,"device-edit",mutation("dining-table",tableId,"update",1,{areaId,label:"T-EDIT",capacity:6,status:"RESERVED",sortOrder:0}));
 assert.equal(update.status,"applied");assert.equal(update.serverVersion,2);
 const areas=await listDining(actor);const table=areas.flatMap(a=>a.tables).find(t=>t.id===tableId);
 assert.ok(table);assert.equal(table.capacity,6);assert.equal(table.status,"RESERVED");assert.equal(table.version,2);
 const pull=await pullDiningChanges(actor,null,20);const change=pull.changes.find(c=>c.entity==="dining-table"&&c.entityId===tableId&&c.serverVersion===2);
 assert.ok(change);assert.equal((change.data as Record<string,unknown>).capacity,6);assert.equal((change.data as Record<string,unknown>).status,"RESERVED");
});

test("génère un QR stable par table et révoque immédiatement l'ancien code",async()=>{
 const{actor}=await setup();const areaId=randomUUID(),tableId=randomUUID();
 await applyDiningMutation(actor,"device-qr",mutation("dining-area",areaId,"create",0,{name:"Salle QR"}));
 await applyDiningMutation(actor,"device-qr",mutation("dining-table",tableId,"create",0,{areaId,label:"QR-1",capacity:4}));
 const first=await getDiningTableQr(actor,tableId);
 assert.equal((await getDiningTableQr(actor,tableId)).token,first.token);
 assert.deepEqual(await resolveDiningTableQr(first.token),{commerceName:(await prisma.commerce.findUniqueOrThrow({where:{id:actor.commerceId}})).name,areaName:"Salle QR",tableLabel:"QR-1"});
 const rotated=await rotateDiningTableQr(actor,tableId);
 assert.notEqual(rotated.token,first.token);
 await assert.rejects(resolveDiningTableQr(first.token),(e:unknown)=>e instanceof DiningQrError&&e.code==="NOT_FOUND");
 assert.deepEqual(await resolveDiningTableQr(rotated.token),{commerceName:(await prisma.commerce.findUniqueOrThrow({where:{id:actor.commerceId}})).name,areaName:"Salle QR",tableLabel:"QR-1"});
});
test("refuse les QR codes altérés et interdit leur gestion au personnel",async()=>{
 const{actor}=await setup();const areaId=randomUUID(),tableId=randomUUID();
 await applyDiningMutation(actor,"device-qr",mutation("dining-area",areaId,"create",0,{name:"Salle sécurisée"}));
 await applyDiningMutation(actor,"device-qr",mutation("dining-table",tableId,"create",0,{areaId,label:"QR-SEC",capacity:2}));
 const issued=await getDiningTableQr(actor,tableId);
 const [body,signature]=issued.token.split(".");assert.ok(body);assert.ok(signature);const tampered=body+"."+(signature[0]==="A"?"B":"A")+signature.slice(1);
 await assert.rejects(resolveDiningTableQr(tampered),(e:unknown)=>e instanceof DiningQrError&&e.code==="INVALID");
 const staff=await prisma.user.create({data:{email:randomUUID()+"@dining.test",displayName:"Personnel QR",passwordHash:"unused"}});
 userIds.push(staff.id);
 const membership=await prisma.membership.create({data:{commerceId:actor.commerceId,userId:staff.id,role:"STAFF"}});
 await assert.rejects(getDiningTableQr({userId:staff.id,commerceId:actor.commerceId,membershipId:membership.id},tableId),(e:unknown)=>e instanceof DiningQrError&&e.code==="FORBIDDEN");
});

test("permet aux clients de commander via QR, d'ajouter des articles et d'appeler le serveur sans doublon",async()=>{
 const {actor}=await setup();const areaId=randomUUID(),tableId=randomUUID();
 await applyDiningMutation(actor,"guest-device",mutation("dining-area",areaId,"create",0,{name:"Salle clients"}));
 await applyDiningMutation(actor,"guest-device",mutation("dining-table",tableId,"create",0,{areaId,label:"G-1",capacity:4}));
 const product=await prisma.product.create({data:{commerceId:actor.commerceId,name:"Jus local",sku:"JUS-"+randomUUID().slice(0,6),unit:"verre",price:"150.00",currencyCode:"HTG"}});
 const qr=await getDiningTableQr(actor,tableId);
 const firstVisit=await openDiningVisit(qr.token),secondVisit=await openDiningVisit(qr.token);
 assert.equal(firstVisit.visitToken,secondVisit.visitToken);
 const menu=await getDiningGuestMenu(firstVisit.visitToken);
 assert.ok(menu.products.some(p=>p.id===product.id));
 const key=randomUUID();
 const created=await submitDiningGuestOrder(firstVisit.visitToken,{idempotencyKey:key,guestName:"Alex",note:null,lines:[{productId:product.id,quantity:"2",note:"Sans glace"}]});
 const replay=await submitDiningGuestOrder(firstVisit.visitToken,{idempotencyKey:key,guestName:"Alex",note:null,lines:[{productId:product.id,quantity:"2",note:"Sans glace"}]});
 assert.equal((created as {orderId:string}).orderId,(replay as {orderId:string}).orderId);
 await assert.rejects(submitDiningGuestOrder(firstVisit.visitToken,{idempotencyKey:key,guestName:"Alex",note:null,lines:[{productId:product.id,quantity:"3",note:"Sans glace"}]}),(e:unknown)=>e instanceof DiningGuestError&&e.code==="CONFLICT");
 assert.equal((created as {total:string}).total,"300.00");
 const orderId=(created as {orderId:string}).orderId;
 const transitioned=await applyOrderMutation(actor,"dining-staff-device",{idempotencyKey:randomUUID(),entity:"order",entityId:orderId,operation:"update",baseVersion:1,localVersion:2,payload:{status:"IN_PREPARATION"}});
 assert.equal(transitioned.status,"applied");
 const orderChanges=await pullCommerceOrderChanges(actor,null,20);
 const orderSnapshot=orderChanges.changes.find(change=>change.entityId===orderId&&change.serverVersion===2);
 assert.ok(orderSnapshot);assert.equal((orderSnapshot.data as Record<string,unknown>).status,"IN_PREPARATION");assert.equal((orderSnapshot.data as Record<string,unknown>).tableLabel,"G-1");assert.equal((orderSnapshot.data as Record<string,unknown>).areaName,"Salle clients");
 const appended=await submitDiningGuestOrder(firstVisit.visitToken,{idempotencyKey:randomUUID(),guestName:"Sam",note:null,orderId:(created as {orderId:string}).orderId,lines:[{productId:product.id,quantity:"1",note:null}]});
 assert.equal((appended as {total:string}).total,"450.00");
 const usdProduct=await prisma.product.create({data:{commerceId:actor.commerceId,name:"Coffee USD",sku:"USD-"+randomUUID().slice(0,6),unit:"cup",price:"2.00",currencyCode:"USD"}});
 await assert.rejects(submitDiningGuestOrder(firstVisit.visitToken,{idempotencyKey:randomUUID(),guestName:"Alex",note:null,orderId:(created as {orderId:string}).orderId,lines:[{productId:usdProduct.id,quantity:"1",note:null}]}),(e:unknown)=>e instanceof DiningGuestError&&e.code==="CONFLICT");
 const requestKey=randomUUID();
 const call=await createDiningServiceRequest(firstVisit.visitToken,{idempotencyKey:requestKey,type:"WAITER",guestName:"Alex"});
 const replayCall=await createDiningServiceRequest(firstVisit.visitToken,{idempotencyKey:requestKey,type:"WAITER",guestName:"Alex"});
 assert.equal(call.id,replayCall.id);
 const activeCall=await createDiningServiceRequest(firstVisit.visitToken,{idempotencyKey:randomUUID(),type:"WAITER",guestName:"Alex"});
 assert.equal(call.id,activeCall.id);
 const concurrentBills=await Promise.all([
   createDiningServiceRequest(firstVisit.visitToken,{idempotencyKey:randomUUID(),type:"BILL",guestName:"Alex"}),
   createDiningServiceRequest(firstVisit.visitToken,{idempotencyKey:randomUUID(),type:"BILL",guestName:"Sam"})
 ]);
 assert.equal(concurrentBills[0]?.id,concurrentBills[1]?.id);
 const requests=await listDiningServiceRequests(actor);assert.equal(requests.length,2);assert.ok(requests.every(r=>r.tableLabel==="G-1"));
 await updateDiningServiceRequest(actor,call.id,"ACKNOWLEDGED");
 await updateDiningServiceRequest(actor,call.id,"RESOLVED");
 await assert.rejects(updateDiningServiceRequest(actor,call.id,"ACKNOWLEDGED"),(e:unknown)=>e instanceof DiningGuestError&&e.code==="CONFLICT");
 await updateDiningServiceRequest(actor,concurrentBills[0]!.id,"RESOLVED");
 assert.equal((await listDiningServiceRequests(actor)).length,0);
 await prisma.order.updateMany({where:{id:(created as {orderId:string}).orderId,commerceId:actor.commerceId},data:{status:"COMPLETED"}});
 const nextVisit=await openDiningVisit(qr.token);
 assert.notEqual(nextVisit.visitToken,firstVisit.visitToken);
 assert.equal((await getDiningGuestMenu(nextVisit.visitToken)).orders.length,0);
});
