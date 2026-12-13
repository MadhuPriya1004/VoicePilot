const fs=require('node:fs');const vm=require('node:vm');const path=require('node:path');
const assert=require('node:assert/strict');
const extension=path.resolve(__dirname,'../extension');
let listener;let local={listening:true,mode:'PHRASE',autoActions:false,requireWake:true,assistantName:'VoicePilot',rememberNames:true,spokenGuidance:false};
let session={armedUntil:0};let scriptCalls=0;
const chrome={
 storage:{local:{get:async d=>({...d,...local}),set:async x=>{Object.assign(local,x)}},session:{get:async d=>({...d,...session}),set:async x=>Object.assign(session,x)}},
 runtime:{onMessage:{addListener:f=>{listener=f}},onInstalled:{addListener:()=>{}},onStartup:{addListener:()=>{}},getURL:p=>'chrome-extension://mock/'+p,sendMessage:async()=>({ok:true})},
 action:{setBadgeText:async()=>{},setBadgeBackgroundColor:async()=>{}},
 tabs:{query:async()=>[{id:1,active:true,url:'https://example.org/article',index:0,pinned:false}],update:async()=>{},create:async()=>{}},
 permissions:{contains:async()=>true},
 scripting:{executeScript:async o=>{scriptCalls++;return [{result:{ok:true,action:'Scrolling down'}}]}},
 notifications:{create:async()=>{}}
};
const context={chrome,Date,URL,console,setTimeout,clearTimeout,fetch:async()=>({ok:true,json:async()=>({ok:true})}),importScripts:(file)=>{vm.runInContext(fs.readFileSync(path.join(extension,file),'utf8'),context)}};
vm.createContext(context);vm.runInContext(fs.readFileSync(path.join(extension,'worker.js'),'utf8'),context);
async function send(m){return new Promise((resolve,reject)=>{const accepted=listener(m,{},resolve);if(!accepted)reject(Error('No listener'))})}
(async()=>{
 let r=await send({type:'PHRASE_RESULT',result:{transcript:'scroll down'}});
 assert.equal(r.accepted,false);assert.equal(session.armedUntil,0);
 r=await send({type:'PHRASE_RESULT',result:{transcript:'hello voicepilot'}});
 assert.equal(r.accepted,true);assert.ok(session.armedUntil>Date.now());
 r=await send({type:'PHRASE_RESULT',result:{transcript:'scroll down'}});
 assert.equal(r.accepted,false);assert.match(r.reason,/Preview only/);assert.ok(session.armedUntil>Date.now());
 r=await send({type:'PHRASE_RESULT',result:{transcript:'[unk]',free_transcript:'my name is priya'}});
 assert.equal(r.accepted,true);assert.equal(local.userName,'Priya');
 r=await send({type:'PHRASE_RESULT',result:{transcript:'what is my name'}});
 assert.equal(r.accepted,true);assert.match(r.action,/Priya/);
 await send({type:'PHRASE_RESULT',result:{transcript:'go to sleep'}});
 assert.equal(session.armedUntil,0);
 r=await send({type:'PHRASE_RESULT',result:{transcript:'scroll up'}});
 assert.equal(r.accepted,false);
 await send({type:'SET_ASSISTANT_NAME',name:'Mira'});
 r=await send({type:'PHRASE_RESULT',result:{transcript:'hello mira scroll down'}});
 assert.equal(r.accepted,false);assert.match(r.reason,/Preview only/);
 await send({type:'SET_AUTO_ACTIONS',enabled:true});
 r=await send({type:'PHRASE_RESULT',result:{transcript:'scroll down'}});
 assert.equal(r.accepted,true);assert.ok(scriptCalls>=1);
 assert.ok(session.armedUntil>Date.now());
 await send({type:'CLEAR_LOCAL_MEMORY'});assert.equal(local.userName,'');
 console.log('PASS worker wake/session/memory/preview/command routing integration tests');
})().catch(e=>{console.error(e.stack);process.exit(1)});
