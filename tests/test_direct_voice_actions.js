// Test the extension's real message router without microphone hardware.
// A transcript is supplied exactly as Vosk would deliver it.
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const path=require('node:path');
const EXT=path.join(__dirname,'..','extension');
const state={listening:true,mode:'PHRASE',requireWake:false,autoActions:true,spokenGuidance:false};
const session={};
const calls=[];
let handler;
const chrome={
  runtime:{
    getURL:p=>'chrome-extension://test-id/'+p,
    onMessage:{addListener:fn=>{handler=fn}},
    onInstalled:{addListener:()=>{}},
    onStartup:{addListener:()=>{}},
    sendMessage:async()=>({ok:true})
  },
  storage:{
    local:{get:async defaults=>({...defaults,...state}),set:async values=>Object.assign(state,values)},
    session:{get:async defaults=>({...defaults,...session}),set:async values=>Object.assign(session,values)}
  },
  tabs:{query:async()=>[{id:3,url:'https://example.org/article',active:true,index:0,pinned:false}]},
  permissions:{contains:async()=>true},
  scripting:{executeScript:async({args})=>{if(typeof args[0]==='string')calls.push(args[0]);return [{result:{ok:true,action:args[0]==='down'?'Scrolling down':'Scrolling up'}}]}},
  notifications:{create:async()=>1},
  action:{setBadgeText:async()=>{},setBadgeBackgroundColor:async()=>{}},
  tts:{stop:()=>{},speak:()=>{}}
};
const context=vm.createContext({chrome,Date,URL,setTimeout,clearTimeout,console});
context.importScripts=(file)=>vm.runInContext(fs.readFileSync(path.join(EXT,file),'utf8'),context,{filename:file});
vm.runInContext(fs.readFileSync(path.join(EXT,'worker.js'),'utf8'),context,{filename:'worker.js'});
async function send(type,result){return new Promise((resolve,reject)=>{
  const timeout=setTimeout(()=>reject(new Error('Worker response timeout')),2000);
  handler({type,result},null,value=>{clearTimeout(timeout);resolve(value)});
});}
(async()=>{
  let r=await send('PHRASE_RESULT',{transcript:'scroll down'});
  assert.equal(r.accepted,true);
  assert.deepEqual(calls,['down']);
  // Explicit switch to preview mode: detect but do not act.
  state.autoActions=false;
  await send('PHRASE_RESULT',{transcript:'scroll up'});
  assert.deepEqual(calls,['down']);
  // No need to say hello when requireWake is false.
  state.autoActions=true;
  await send('PHRASE_RESULT',{transcript:'scroll up'});
  // 1.6-second cooldown prevents adjacent triggers; wait by fake-last executed age.
  assert.equal(state.lastPrediction.command,'up');
  // Wake mode rejects direct utterances unless armed.
  state.requireWake=true;
  const out=await send('PHRASE_RESULT',{transcript:'scroll down'});
  assert.equal(out.accepted,false);
  await send('PHRASE_RESULT',{transcript:'hello'});
  assert.ok(session.armedUntil>Date.now());
  console.log('Direct voice-to-scroll router tests passed (Vosk transcript mocked).');
})().catch(e=>{console.error(e);process.exit(1)});
