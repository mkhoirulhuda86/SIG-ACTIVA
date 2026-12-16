import {otap} from '@/lib/desktop-agent/ota-prod-disabled-bindings';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export const GET=otap.read;
export const POST=otap.adminWrite;
