import { NextResponse } from "next/server";
import { getCurrentSession } from "@/src/auth/current-session";
import { listCommerceCustomers, CustomerSyncError } from "@/src/customers/customers";
export const runtime="nodejs";
export const dynamic="force-dynamic";
const headers={"Cache-Control":"no-store, max-age=0"};
export async function GET() {
  try {
    const session=await getCurrentSession();
    if(!session) return NextResponse.json({error:"Authentification requise."},{status:401,headers});
    const customers=await listCommerceCustomers({userId:session.user.id,commerceId:session.commerce.id,membershipId:session.membership.id});
    return NextResponse.json({customers},{headers});
  } catch(error) {
    if(error instanceof CustomerSyncError) return NextResponse.json({error:error.message},{status:error.code==="FORBIDDEN"?403:400,headers});
    return NextResponse.json({error:"Clients temporairement indisponibles."},{status:503,headers});
  }
}
