import type { LocalRecord, JsonValue } from "./types";
import { META_STORE, OUTBOX_STORE, RECORDS_STORE, type CommerceDatabase, requestResult, transactionDone } from "./database";
import type { ServerChange } from "../sync/protocol";
import { getOrCreateDeviceId as deviceId } from "./product-cache";
export const getOrCreateCustomerDeviceId = deviceId;
export async function getCustomerCursor(db:CommerceDatabase):Promise<string|null>{
 const tx=db.transaction(META_STORE,"readonly");const done=transactionDone(tx);
 const item=await requestResult<{key:string;value:string}|undefined>(tx.objectStore(META_STORE).get("customer-cursor"));await done;return item?.value??null;
}
export async function cacheCustomerSnapshots(db:CommerceDatabase,commerceId:string,customers:Record<string,unknown>[]):Promise<void>{
 const tx=db.transaction(RECORDS_STORE,"readwrite");const done=transactionDone(tx);const store=tx.objectStore(RECORDS_STORE);
 for(const customer of customers){if(typeof customer.id!=="string"||typeof customer.version!=="number")continue;
 const current=await requestResult<LocalRecord|undefined>(store.get(["customer",customer.id]));if(current?.dirty)continue;
 store.put({id:customer.id,commerceId,entity:"customer",version:customer.version,serverVersion:customer.version,updatedAt:typeof customer.updatedAt==="string"?customer.updatedAt:new Date().toISOString(),dirty:false,deleted:false,data:customer as unknown as JsonValue} satisfies LocalRecord);
 }await done;
}
export async function applyCustomerPullPage(db:CommerceDatabase,commerceId:string,changes:ServerChange[],nextCursor:string):Promise<void>{
 const tx=db.transaction([RECORDS_STORE,OUTBOX_STORE,META_STORE],"readwrite");const done=transactionDone(tx);
 const records=tx.objectStore(RECORDS_STORE),outbox=tx.objectStore(OUTBOX_STORE);
 const jobs=await requestResult<Array<{id:string;entity:string;entityId:string;status:string;leaseUntil:number|null;leaseToken:string|null}>>(outbox.getAll());
 for(const change of changes){if(change.entity!=="customer")continue;
 const current=await requestResult<LocalRecord|undefined>(records.get(["customer",change.entityId]));
 if(current?.dirty&&current.serverVersion!==null&&change.serverVersion<=current.serverVersion)continue;
 if(current?.dirty){for(const job of jobs){if(job.entity==="customer"&&job.entityId===change.entityId&&job.status!=="conflict")outbox.put({...job,status:"conflict",leaseUntil:null,leaseToken:null,lastError:"Modification distante reçue pendant une modification locale."});}continue;}
 records.put({id:change.entityId,commerceId,entity:"customer",version:change.serverVersion,serverVersion:change.serverVersion,updatedAt:new Date().toISOString(),dirty:false,deleted:change.deleted,data:change.data??null} satisfies LocalRecord);
 }
 tx.objectStore(META_STORE).put({key:"customer-cursor",value:nextCursor});await done;
}
