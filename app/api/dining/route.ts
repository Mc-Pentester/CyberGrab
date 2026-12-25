import {NextResponse} from "next/server";
import {getCurrentSession} from "@/src/auth/current-session";
import {listDining,DiningError} from "@/src/dining/dining";
export const runtime="nodejs";export const dynamic="force-dynamic";
export async function GET(){try{const s=await getCurrentSession();if(!s)return NextResponse.json({error:"Authentification requise."},{status:401});const areas=await listDining({userId:s.user.id,commerceId:s.commerce.id,membershipId:s.membership.id});return NextResponse.json({areas},{headers:{"Cache-Control":"no-store, max-age=0"}});}catch(e){if(e instanceof DiningError)return NextResponse.json({error:e.message},{status:e.code==="FORBIDDEN"?403:400});return NextResponse.json({error:"Chargement des salles indisponible."},{status:503});}}