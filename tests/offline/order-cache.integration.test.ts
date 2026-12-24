import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { afterEach } from "node:test";
import { openCommerceDatabase } from "../../src/offline/database";
import { enqueueLocalMutation, getLocalRecord, listOutboxJobs } from "../../src/offline/outbox";
import { applyOrderPullPage, getOrderCursor } from "../../src/offline/order-cache";
import type { ServerChange } from "../../src/sync/protocol";
const dbs:IDBDatabase[]=[],ids:string[]=[];
async function setup(){const id=randomUUID();ids.push(id);const db=await openCommerceDatabase(id);dbs.push(db);return{db,id};}
afterEach(async()=>{for(const db of dbs)db.close();for(const id of ids)await new Promise<void>((resolve,reject)=>{const r=indexedDB.deleteDatabase("cybergrab-local-v1:"+encodeURIComponent(id));r.onsuccess=()=>resolve();r.onerror=()=>reject(r.error);});dbs.length=0;ids.length=0;});
function change(id:string,version:number,status:string):ServerChange{return{changeCursor:"order-"+version,entity:"order",entityId:id,serverVersion:version,deleted:false,data:{id,orderNumber:"CG-TEST",status,version,total:"20.00",currencyCode:"HTG",lines:[]}};}
test("stocke les commandes distantes et avance le curseur pull",async()=>{const{db,id}=await setup();await applyOrderPullPage(db,id,[change("order-a",1,"DRAFT")],"cursor-a");assert.equal((await getLocalRecord(db,"order","order-a"))?.serverVersion,1);assert.equal(await getOrderCursor(db),"cursor-a");});
test("conserve la modification locale et marque la file en conflit lors d'un changement distant",async()=>{const{db,id}=await setup();await applyOrderPullPage(db,id,[change("order-b",1,"DRAFT")],"cursor-1");await enqueueLocalMutation(db,id,{entity:"order",entityId:"order-b",operation:"update",baseVersion:1,expectedLocalVersion:1,payload:{status:"CONFIRMED"}});await applyOrderPullPage(db,id,[change("order-b",2,"IN_PREPARATION")],"cursor-2");assert.deepEqual((await getLocalRecord(db,"order","order-b"))?.data,{status:"CONFIRMED"});assert.equal((await listOutboxJobs(db))[0]?.status,"conflict");assert.equal(await getOrderCursor(db),"cursor-2");});
test("ignore un changement déjà acquitté au même numéro de version",async()=>{const{db,id}=await setup();await applyOrderPullPage(db,id,[change("order-c",1,"DRAFT")],"cursor-1");await enqueueLocalMutation(db,id,{entity:"order",entityId:"order-c",operation:"update",baseVersion:1,expectedLocalVersion:1,payload:{status:"CONFIRMED"}});await applyOrderPullPage(db,id,[change("order-c",1,"DRAFT")],"cursor-2");assert.equal((await listOutboxJobs(db))[0]?.status,"pending");});
