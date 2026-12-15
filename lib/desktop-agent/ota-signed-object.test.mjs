import {signedStageObject as f} from './ota-signed-object.mjs';
import assert from 'node:assert/strict';
const ref='hrphqahroytajufkfkxg',r='7ec6898f-5a55-446a-bcab-ba2c33c445fd',d='a'.repeat(64),
 k=r+'/'+d+'.zip',u='https://'+ref+'.supabase.co/storage/v1/object/sign/desktop-agent-ota/'+k+'?token=a.b.c', j=url=>JSON.stringify({[k]:url});
assert.equal(f(j(u),ref,r,d),u);
for(const url of [u.replace(ref,'qkduwopjxagzcdvzsddf'),u.replace(ref+'.supabase.co','evil.example'),u.replace('https','http'),u.replace('/sign/','/authenticated/'),u.replace('desktop-agent-ota','other'),u.replace('.zip','.ZIP'),u.replace('.zip','%2eZip'),u+'#a',u+'&token=x.y.z',u+'&x=y',u.replace('a.b.c','a/b'),u.replace('https://','https://x@y'),u.replace(ref+'.supabase.co',ref+'.supabase.co:443')]) assert.equal(f(j(url),ref,r,d),null,url);
assert.equal(f(j(u),'qkduwopjxagzcdvzsddf',r,d),null);
assert.equal(f(j(u),ref,r,'b'.repeat(64)),null);
assert.equal(f(j(u),ref,'../x',d),null);
assert.equal(f('{}',ref,r,d),null);
assert.equal(f('invalid json',ref,r,d),null);
assert.equal(f(JSON.stringify({[k]:u,a:1,b:2,c:3}),ref,r,d),null);
console.log('20 signed-object scope checks passed');
