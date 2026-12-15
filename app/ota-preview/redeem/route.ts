import type {NextRequest} from 'next/server';
import {ownerConfig,ownerRedeem,ownerReply} from '@/lib/desktop-agent/ota-owner-link';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function POST(req:NextRequest){
 const host=ownerConfig(req);return host?ownerRedeem(req,host):ownerReply({ok:false},404);
}
