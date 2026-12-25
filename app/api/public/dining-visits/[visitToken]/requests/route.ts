import {NextResponse} from "next/server";
import {createDiningServiceRequest,DiningGuestError} from "@/src/dining/guest-orders";
import {getCanonicalAppOrigin,isJsonRequest,readJsonObject,validateSameOriginMutation} from "@/src/auth/request-security";
export const runtime="nodejs";export const dynamic="force-dynamic";
export async function POST(request:Request,context:{params:Promise<{visitToken:string}>}){
 let origin:string;try{origin=getCanonicalAppOrigin(request);}catch{return NextResponse.json({error:"Configuration de sécurité indisponible."},{status:503});}
 if(validateSameOriginMutation(request,origin))return NextResponse.json({error:"Requête inter-origine refusée."},{status:403});
 if(!isJsonRequest(request))return NextResponse.json({error:"Content-Type application/json requis."},{status:415});
 try{const body=await readJsonObject(request,8192);const {visitToken}=await context.params;
 if(typeof body.idempotencyKey!=="string"||(body.type!=="WAITER"&&body.type!=="BILL")||(body.guestName!==null&&body.guestName!==undefined&&typeof body.guestName!=="string"))return NextResponse.json({error:"Demande invalide."},{status:400});
 const result=await createDiningServiceRequest(visitToken,{idempotencyKey:body.idempotencyKey,type:body.type,guestName:typeof body.guestName==="string"?body.guestName:null});
 return NextResponse.json(result,{headers:{"Cache-Control":"no-store, max-age=0"}});
 }catch(e){if(e instanceof DiningGuestError)return NextResponse.json({error:e.message},{status:e.code==="CONFIGURATION"?503:e.code==="CLOSED"?410:e.code==="CONFLICT"?409:400});return NextResponse.json({error:"Demande temporairement indisponible."},{status:503});}
}