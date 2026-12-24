import type { LocalRecord, JsonValue } from "./types";
import { META_STORE, OUTBOX_STORE, RECORDS_STORE, type CommerceDatabase, requestResult, transactionDone } from "./database";
import type { ServerChange } from "../sync/protocol";

export async function getOrderCursor(db: CommerceDatabase): Promise<string | null> {
  const tx=db.transaction(META_STORE,"readonly"); const done=transactionDone(tx);
  const value=await requestResult<{key:string;value:string}|undefined>(tx.objectStore(META_STORE).get("order-cursor"));
  await done; return value?.value??null;
}

export async function cacheOrderSnapshots(db: CommerceDatabase, commerceId: string, orders: Record<string,unknown>[]): Promise<void> {
  const tx=db.transaction(RECORDS_STORE,"readwrite"); const done=transactionDone(tx); const store=tx.objectStore(RECORDS_STORE);
  for(const order of orders){
    if(typeof order.id!=="string"||typeof order.version!=="number") continue;
    const current=await requestResult<LocalRecord|undefined>(store.get(["order",order.id]));
    if(current?.dirty) continue;
    store.put({id:order.id,commerceId,entity:"order",version:order.version,serverVersion:order.version,
      updatedAt:typeof order.updatedAt==="string"?order.updatedAt:new Date().toISOString(),dirty:false,deleted:false,data:order as unknown as JsonValue} satisfies LocalRecord);
  }
  await done;
}

export async function applyOrderPullPage(db: CommerceDatabase, commerceId: string, changes: ServerChange[], nextCursor: string): Promise<void> {
  const tx=db.transaction([RECORDS_STORE,OUTBOX_STORE,META_STORE],"readwrite"); const done=transactionDone(tx);
  const records=tx.objectStore(RECORDS_STORE),outbox=tx.objectStore(OUTBOX_STORE);
  const jobs=await requestResult<Array<{id:string;entity:string;entityId:string;status:string;leaseUntil:number|null;leaseToken:string|null}>>(outbox.getAll());
  for(const change of changes){
    if(change.entity!=="order") continue;
    const current=await requestResult<LocalRecord|undefined>(records.get(["order",change.entityId]));
    if(current?.dirty && current.serverVersion!==null && change.serverVersion<=current.serverVersion) continue;
    if(current?.dirty){
      for(const job of jobs) if(job.entity==="order"&&job.entityId===change.entityId&&job.status!=="conflict")
        outbox.put({...job,status:"conflict",leaseUntil:null,leaseToken:null,lastError:"Commande modifiée sur un autre appareil."});
      continue;
    }
    records.put({id:change.entityId,commerceId,entity:"order",version:change.serverVersion,serverVersion:change.serverVersion,
      updatedAt:new Date().toISOString(),dirty:false,deleted:change.deleted,data:change.data??null} satisfies LocalRecord);
  }
  tx.objectStore(META_STORE).put({key:"order-cursor",value:nextCursor});
  await done;
}
