import { NextResponse } from "next/server";
import { getCurrentSession } from "@/src/auth/current-session";
import { applyCustomerMutation, CustomerSyncError } from "@/src/customers/customers";
import { getCanonicalAppOrigin, isJsonRequest, readJsonObject, validateSameOriginMutation } from "@/src/auth/request-security";
import { parsePushRequest } from "@/src/sync/protocol";
export const runtime="nodejs";
export const dynamic="force-dynamic";
const headers={"Cache-Control":"no-store, max-age=0"};
export async function POST(request:Request) {
  let origin:string;
  try { origin=getCanonicalAppOrigin(request); } catch { return NextResponse.json({error:"Configuration de sécurité indisponible."},{status:503,headers}); }
  if(validateSameOriginMutation(request,origin)) return NextResponse.json({error:"Requête inter-origine refusée."},{status:403,headers});
  if(!isJsonRequest(request)) return NextResponse.json({error:"Content-Type application/json requis."},{status:415,headers});
  try {
    const session=await getCurrentSession();
    if(!session) return NextResponse.json({error:"Authentification requise."},{status:401,headers});
    let body:Record<string,unknown>;
    try { body=await readJsonObject(request,13_000_000); } catch { return NextResponse.json({error:"Corps JSON invalide ou trop volumineux."},{status:400,headers}); }
    let push;
    try { push=parsePushRequest(body); } catch(error) { return NextResponse.json({error:error instanceof Error?error.message:"Lot invalide."},{status:400,headers}); }
    if(push.mutations.some(m=>m.entity!=="customer")) return NextResponse.json({error:"Cette route accepte uniquement les mutations client."},{status:400,headers});
    const actor={userId:session.user.id,commerceId:session.commerce.id,membershipId:session.membership.id};
    const results=[];
    for(const mutation of push.mutations) {
      try { results.push(await applyCustomerMutation(actor,push.deviceId,mutation)); }
      catch(error) {
        if(error instanceof CustomerSyncError && error.code!=="CONFIGURATION") results.push({idempotencyKey:mutation.idempotencyKey,status:"rejected",code:error.code==="FORBIDDEN"?"FORBIDDEN":"VALIDATION_ERROR",retryable:false,message:error.message});
        else throw error;
      }
    }
    return NextResponse.json({protocolVersion:push.protocolVersion,results},{headers});
  } catch(error) {
    if(error instanceof CustomerSyncError) return NextResponse.json({error:error.message},{status:error.code==="FORBIDDEN"?403:error.code==="CONFLICT"?409:503,headers});
    return NextResponse.json({error:"Synchronisation clients temporairement indisponible."},{status:503,headers});
  }
}
