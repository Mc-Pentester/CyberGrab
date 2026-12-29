import {NextResponse} from "next/server";
import {openDiningVisit,DiningGuestError} from "@/src/dining/guest-orders";
import {DiningQrError} from "@/src/dining/table-qr";
import {getCanonicalAppOrigin,validateSameOriginMutation} from "@/src/auth/request-security";
export const runtime="nodejs";export const dynamic="force-dynamic";
export async function POST(request:Request,context:{params:Promise<{token:string}>}){
 let origin:string;try{origin=getCanonicalAppOrigin(request);}catch{return NextResponse.json({error:"Configuration de sécurité indisponible."},{status:503});}
 if(validateSameOriginMutation(request,origin))return NextResponse.json({error:"Requête inter-origine refusée."},{status:403});
 try{const {token}=await context.params;const data=await openDiningVisit(token);return NextResponse.json(data,{headers:{"Cache-Control":"no-store, max-age=0"}});}
 catch(e){if(e instanceof DiningGuestError||e instanceof DiningQrError)return NextResponse.json({error:e.message},{status:e instanceof DiningGuestError&&e.code==="CONFIGURATION"?503:e instanceof DiningGuestError&&e.code==="CLOSED"?410:e instanceof DiningGuestError&&e.code==="CONFLICT"?409:404});return NextResponse.json({error:"Ouverture de la session impossible."},{status:503});}
}