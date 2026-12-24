import { NextResponse } from "next/server";
import { getCurrentSession } from "@/src/auth/current-session";
import { pullCommerceCustomerChanges, CustomerSyncError } from "@/src/customers/customers";
export const runtime="nodejs";
export const dynamic="force-dynamic";
const headers={"Cache-Control":"no-store, max-age=0"};
export async function GET(request:Request) {
  try {
    const session=await getCurrentSession();
    if(!session) return NextResponse.json({error:"Authentification requise."},{status:401,headers});
    const url=new URL(request.url); const cursor=url.searchParams.get("cursor"); const raw=url.searchParams.get("limit")??"100";
    if(!/^\d{1,3}$/.test(raw)) return NextResponse.json({error:"Limite invalide."},{status:400,headers});
    const result=await pullCommerceCustomerChanges({userId:session.user.id,commerceId:session.commerce.id,membershipId:session.membership.id},cursor,Number(raw));
    return NextResponse.json(result,{headers});
  } catch(error) {
    if(error instanceof CustomerSyncError) return NextResponse.json({error:error.message},{status:error.code==="FORBIDDEN"?403:error.code==="CONFIGURATION"?503:400,headers});
    return NextResponse.json({error:"Synchronisation clients temporairement indisponible."},{status:503,headers});
  }
}
