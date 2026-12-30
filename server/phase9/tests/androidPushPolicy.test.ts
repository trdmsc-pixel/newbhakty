import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { categoryForKind, credentialOf, envelope, registrationOf, stableId, SENDER, PROJECT } from '../../androidPushPolicy.js';
const fid='c123456789012345678901', registration='b9201f79-1234-4123-a123-012345678901';
test('validate registration and fail closed for unexpected fields',()=>{
  assert.deepEqual(registrationOf({fid,registration,categories:'mail,mail,studio'}),{fid,registration,categories:['mail','studio']});
  for(const x of [{fid:'legacy-token-abc',registration,categories:'mail'},{fid,registration,categories:'admin'},{fid,registration,categories:'mail',owner:'any'},{fid,registration:'bad',categories:''}])assert.equal(registrationOf(x),null);
});
test('generic FID-only envelope, no message title/body or external target',()=>{
  const id=stableId('event','a');const x=envelope(fid,registration,id,'mail');assert.deepEqual(Object.keys(x.message.data).sort(),['category','id','path','registration','v']);assert.equal(x.message.fid,fid);assert.equal(x.message.data.path,'/studio-os/mail');assert.equal('notification' in x.message,false);assert.equal('token' in x.message,false);assert.equal(envelope(fid,registration,id,'copilot',registration).message.data.path,'/studio-os/copilot?chat='+registration);assert.equal(envelope(fid,registration,id,'tasks').message.data.path,'/studio-os/tasks');assert.equal(envelope(fid,registration,id,'copilot','https://example.com').message.data.path,'/studio-os/copilot');assert.throws(()=>envelope('invalid',registration,id,'mail'));
});
test('stable independent event and delivery IDs',()=>{
  assert.equal(stableId('a','b'),stableId('a','b'));assert.notEqual(stableId('ab','c'),stableId('a','bc'));assert.notEqual(stableId('device-a','event-a'),stableId('device-b','event-a'));
});
test('only dedicated sender/project and valid RSA credential accepted',()=>{
  const {privateKey}=generateKeyPairSync('rsa',{modulusLength:2048});const c={type:'service_account',project_id:PROJECT,client_email:SENDER,private_key:privateKey.export({type:'pkcs8',format:'pem'}).toString()};assert.ok(credentialOf(c));assert.equal(credentialOf({...c,project_id:'other'}),null);assert.equal(credentialOf({...c,client_email:'firebase-adminsdk@example.com'}),null);assert.equal(credentialOf({...c,private_key:'bad'}),null);
});
test('category-specific routing; no web test push replay',()=>{
  assert.equal(categoryForKind('portal_comment'),'projects');assert.equal(categoryForKind('promise_due_3h'),'tasks');assert.equal(categoryForKind('mail_later'),'mail');assert.equal(categoryForKind('test_push'),null);assert.equal(categoryForKind('copilot_answer'),'copilot');
});

test('private database schema exposes only bounded registration and receipt metadata',async()=>{
  const {createMissing,PRIVATE}=await import('../../mysql/ddl.js');
  for(const key of ['studio_android_devices','studio_android_deliveries']){
    assert.ok(PRIVATE[key]);const ddl=createMissing(key);assert.match(ddl,/CREATE TABLE IF NOT EXISTS/);assert.match(ddl,/PRIMARY KEY/);assert.doesNotMatch(ddl,/client_name|subject|answer|private_key/);
  }
});
