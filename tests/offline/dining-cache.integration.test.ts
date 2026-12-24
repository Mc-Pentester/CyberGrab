import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import test,{afterEach} from "node:test";
import {openCommerceDatabase} from "../../src/offline/database";
import {enqueueLocalMutation,listOutboxJobs,listLocalRecords} from "../../src/offline/outbox";
import {applyDiningPullPage,getDiningCursor} from "../../src/offline/dining-cache";
const ids:string[]=[],dbs:IDBDatabase[]=[];
async function setup(){const id=randomUUID();ids.push(id);const db=await openCommerceDatabase(id);dbs.push(db);return{id,db};}
afterEach(async()=>{for(const d of dbs)d.close();for(const id of ids)await new Promise<void>((resolve,reject)=>{const r=indexedDB.deleteDatabase("cybergrab-local-v1:"+encodeURIComponent(id));r.onsuccess=()=>resolve();r.onerror=()=>reject(r.error);});ids.length=0;dbs.length=0;});
test("création locale d'une salle et d'une table garde les mutations dans la file",async()=>{const{id,db}=await setup();await enqueueLocalMutation(db,id,{entity:"dining-area",entityId:"area-1",operation:"create",baseVersion:0,payload:{name:"Terrasse"}});await enqueueLocalMutation(db,id,{entity:"dining-table",entityId:"table-1",operation:"create",baseVersion:0,payload:{areaId:"area-1",label:"T1",capacity:4}});const jobs=await listOutboxJobs(db);assert.deepEqual(jobs.map(x=>x.entity),["dining-area","dining-table"]);assert.equal((await listLocalRecords(db,"dining-table"))[0]?.dirty,true);});
test("pull applique les changements et avance son curseur atomiquement",async()=>{const{id,db}=await setup();await applyDiningPullPage(db,id,[{changeCursor:"x",entity:"dining-area",entityId:"a1",serverVersion:1,deleted:false,data:{id:"a1",name:"Salle"}}],"signed-cursor");assert.equal((await listLocalRecords(db,"dining-area"))[0]?.serverVersion,1);assert.equal(await getDiningCursor(db),"signed-cursor");});
test("une modification locale n'est pas écrasée par un pull distant",async()=>{const{id,db}=await setup();await applyDiningPullPage(db,id,[{changeCursor:"x",entity:"dining-area",entityId:"a1",serverVersion:1,deleted:false,data:{id:"a1",name:"Salle"}}],"c1");await enqueueLocalMutation(db,id,{entity:"dining-area",entityId:"a1",operation:"update",baseVersion:1,expectedLocalVersion:1,payload:{name:"Ma salle"}});await applyDiningPullPage(db,id,[{changeCursor:"y",entity:"dining-area",entityId:"a1",serverVersion:2,deleted:false,data:{id:"a1",name:"Salle distante"}}],"c2");assert.equal((await listLocalRecords(db,"dining-area"))[0]?.dirty,true);assert.equal((await listOutboxJobs(db))[0]?.status,"conflict");});
