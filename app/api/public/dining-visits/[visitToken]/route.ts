import {NextResponse} from "next/server";
import {getDiningGuestMenu,DiningGuestError} from "@/src/dining/guest-orders";
export const runtime="nodejs";export const dynamic="force-dynamic";
export async function GET(_request:Request,context:{params:Promise<{visitToken:string}>}){
 try{const {visitToken}=await context.params;return NextResponse.json(await getDiningGuestMenu(visitToken),{headers:{"Cache-Control":"no-store, max-age=0"}});}
 catch(e){if(e instanceof DiningGuestError)return NextResponse.json({error:e.message},{status:e.code==="CONFIGURATION"?503:e.code==="CLOSED"?410:e.code==="NOT_FOUND"?404:400});return NextResponse.json({error:"Menu temporairement indisponible."},{status:503});}
}