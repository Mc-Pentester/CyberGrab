import {NextResponse} from "next/server";
import {getCurrentSession} from "@/src/auth/current-session";
import {listDiningServiceRequests,updateDiningServiceRequest,DiningGuestError} from "@/src/dining/guest-orders";
import {getCanonicalAppOrigin,isJsonRequest,readJsonObject,validateSameOriginMutation} from "@/src/auth/request-security";
export const runtime="nodejs";export const dynamic="force-dynamic";const noStore={"Cache-Control":"no-store, max-age=0"};
export async function GET(){try{const s=await getCurrentSession();if(!s)return NextResponse.json({error:"Authentification requise."},{status:401,headers:noStore});const requests=await listDiningServiceRequests({userId:s.user.id,commerceId:s.commerce.id,membershipId:s.membership.id});return NextResponse.json({requests},{headers:noStore});}
catch(e){if(e instanceof DiningGuestError)return NextResponse.json({error:e.message},{status:e.code==="CONFLICT"?403:400,headers:noStore});return NextResponse.json({error:"Lecture des demandes impossible."},{status:503,headers:noStore});}}
export async function PATCH(request:Request){let origin:string;try{origin=getCanonicalAppOrigin(request);}catch{return NextResponse.json({error:"Configuration de sécurité indisponible."},{status:503,headers:noStore});}
if(validateSameOriginMutation(request,origin))return NextResponse.json({error:"Requête inter-origine refusée."},{status:403,headers:noStore});if(!isJsonRequest(request))return NextResponse.json({error:"Content-Type application/json requis."},{status:415,headers:noStore});
try{const s=await getCurrentSession();if(!s)return NextResponse.json({error:"Authentification requise."},{status:401,headers:noStore});const b=await readJsonObject(request,8192);if(typeof b.id!=="string"||(b.status!=="ACKNOWLEDGED"&&b.status!=="RESOLVED"))return NextResponse.json({error:"Modification invalide."},{status:400,headers:noStore});
const result=await updateDiningServiceRequest({userId:s.user.id,commerceId:s.commerce.id,membershipId:s.membership.id},b.id,b.status);return NextResponse.json(result,{headers:noStore});}
catch(e){if(e instanceof DiningGuestError)return NextResponse.json({error:e.message},{status:e.code==="NOT_FOUND"?404:e.code==="CONFLICT"?403:400,headers:noStore});return NextResponse.json({error:"Modification impossible."},{status:503,headers:noStore});}}
}