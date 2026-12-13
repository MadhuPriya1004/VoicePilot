// Simulated video playback and collision test. No live Chrome/YouTube coverage.
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const path=require('node:path');
const EXT=path.join(__dirname,'..','extension');
const state={listening:true,mode:'PHRASE',requireWake:false,autoActions:true,spokenGuidance:false};
const session={};
let handler;let attempts=0;let pauses=0;
const video={paused:true,ended:false,
  classList:{contains:v=>v==='html5-main-video'},
  getBoundingClientRect:()=>({width:800,height:500}),
  async play(){attempts++;
    if(attempts===1){ await new Promise(r=>setTimeout(r,60)); throw new Error('The play() request was interrupted by a call to pause().'); }
    this.paused=false;
  },
  pause(){pauses++;this.paused=true;}
};
const chrome={
  runtime:{getURL:p=>'chrome-extension://id/'+p,onMessage:{addListener:fn=>handler=fn},onInstalled:{addListener:()=>{}},onStartup:{addListener:()=>{}},sendMessage:async()=>({ok:true})},
  storage:{local:{get:async defaults=>({...defaults,...state}),set:async obj=>Object.assign(state,obj)},session:{get:async defaults=>({...defaults,...session}),set:async obj=>Object.assign(session,obj)}},
  tabs:{query:async()=>[{id:1,url:'https://www.youtube.com/watch?v=demo',active:true,index:0}]},
  permissions:{contains:async()=>true},
  scripting:{executeScript:async({func,args})=>{
    const page=vm.createContext({document:{querySelectorAll:()=>[video],querySelector:()=>null},location:{hostname:'www.youtube.com'},setTimeout});
    const f=vm.runInContext('('+func.toString()+')',page);
    return [{result:await f(...args)}];
  }},
  notifications:{create:async()=>1},
  action:{setBadgeText:async()=>{},setBadgeBackgroundColor:async()=>{}},
  tts:{stop:()=>{},speak:()=>{}}
};
const context=vm.createContext({chrome,Date,URL,setTimeout,clearTimeout,console});
context.importScripts=file=>vm.runInContext(fs.readFileSync(path.join(EXT,file),'utf8'),context);
vm.runInContext(fs.readFileSync(path.join(EXT,'worker.js'),'utf8'),context);
const send=(word,source='manual')=>new Promise(resolve=>handler({type:'COMMAND',word,source},null,resolve));
(async()=>{
  const go=send('go');
  await new Promise(r=>setTimeout(r,15));
  const conflict=await send('stop','Vosk');
  assert.equal(conflict.accepted,false,'second voice command should be blocked while play pending');
  const result=await go;
  assert.equal(result.accepted,true, result.reason);
  assert.equal(attempts,2,'interrupted play retried once');
  assert.equal(pauses,0,'no stop was issued during pending play');
  const already=await send('go');
  assert.equal(already.accepted,true);
  assert.equal(attempts,2,'does not restart a playing video');
  console.log('Video retry and conflicting-command guard: PASS');
})().catch(e=>{console.error(e);process.exit(1)});
