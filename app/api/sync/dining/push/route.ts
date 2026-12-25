import {NextResponse} from "next/server";
import {getCurrentSession} from "@/src/auth/current-session";
import {getCanonicalAppOrigin,isJsonRequest,readJsonObject,validateSameOriginMutation} from "@/src/auth/request-security";
import {parsePushRequest} from "@/src/sync/protocol";
import {applyDiningMutation,DiningError} from "@/src/dining/dining";
export const runtime="nodejs";export const dynamic="force-dynamic";const headers={"Cache-Control":"no-store, max-age=0"};
export async function POST(request:Request){
 let origin:string;try{origin=getCanonicalAppOrigin(request);}catch{return NextResponse.json({error:"Configuration de sécurité indisponible."},{status:503,headers});}
 if(validateSameOriginMutation(request,origin))return NextResponse.json({error:"Requête inter-origine refusée."},{status:403,headers});
 if(!isJsonRequest(request))return NextResponse.json({error:"Content-Type application/json requis."},{status:415,headers});
 try{
  const session=await getCurrentSession();if(!session)return NextResponse.json({error:"Authentification requise."},{status:401,headers});
  let body:Record<string,unknown>;try{body=await readJsonObject(request,13_000_000);}catch{return NextResponse.json({error:"Corps JSON invalide ou trop volumineux."},{status:400,headers});}
  let push;try{push=parsePushRequest(body);}catch(e){return NextResponse.json({error:e instanceof Error?e.message:"Lot invalide."},{status:400,headers});}
  if(push.mutations.some(m=>m.entity!=="dining-area"&&m.entity!=="dining-table"))return NextResponse.json({error:"Cette route accepte uniquement les salles et tables."},{status:400,headers});
  const actor={userId:session.user.id,commerceId:session.commerce.id,membershipId:session.membership.id};const results=[];
  for(const mutation of push.mutations){try{results.push(await applyDiningMutation(actor,push.deviceId,mutation));}catch(e){if(e instanceof DiningError&&e.code!=="CONFIGURATION")results.push({idempotencyKey:mutation.idempotencyKey,status:"rejected",code:e.code==="FORBIDDEN"?"FORBIDDEN":e.code==="DEPENDENCY_MISSING"?"DEPENDENCY_MISSING":"VALIDATION_ERROR",retryable:false,message:e.message});else throw e;}}
  return NextResponse.json({protocolVersion:push.protocolVersion,results},{headers});
 }catch(e){if(e instanceof DiningError)return NextResponse.json({error:e.message},{status:e.code==="FORBIDDEN"?403:e.code==="CONFIGURATION"?503:e.code==="CONFLICT"?409:400,headers});return NextResponse.json({error:"Synchronisation des salles et tables indisponible."},{status:503,headers});}
}