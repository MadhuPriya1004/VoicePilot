let stream, audioCtx, processor, source;
let buffers=[], busy=false, active=false, mode='CNN', extraPhrases=[];
let recent=[], utterance=[], speaking=false, quietFrames=0, lastErrorAt=0;
let lastVisual=0;
let lastError='';let selectedProfile='general';let muteUntil=0;
function resample(samples,fromRate,toRate=16000){
  const n=Math.round(samples.length*toRate/fromRate),out=new Float32Array(n);
  for(let i=0;i<n;i++){
    const p=i*fromRate/toRate,j=Math.floor(p),f=p-j;
    out[i]=(samples[Math.min(j,samples.length-1)]||0)*(1-f)+(samples[Math.min(j+1,samples.length-1)]||0)*f;
  }return out;
}
function join(parts){const size=parts.reduce((s,a)=>s+a.length,0),result=new Float32Array(size);let pos=0;
  for(const a of parts){result.set(a,pos);pos+=a.length;}return result;}
function pickWordWindow(pcm){
  // Align isolated keywords around the first strong acoustic onset.
  // Experimental energy-based onset detection; not a full VAD or phrase ASR.
  const n=16000,out=new Float32Array(n);
  const hop=160,win=320,levels=[];
  for(let i=0;i+win<=pcm.length;i+=hop){
    let sum=0;for(let j=0;j<win;j++)sum+=pcm[i+j]*pcm[i+j];
    levels.push(Math.sqrt(sum/win));
  }
  const peak=Math.max(...levels,0),threshold=Math.max(.004,peak*.17);
  const onset=levels.findIndex(x=>x>threshold);
  const start=Math.max(0,(onset<0?0:onset*hop)-1600);
  out.set(pcm.slice(start,start+n));
  return out;
}
async function infer(pcm, phrase=false){
  if(!active||busy)return;
  const rms=Math.sqrt(pcm.reduce((s,v)=>s+v*v,0)/Math.max(1,pcm.length));
  if(rms<0.004)return;
  busy=true;
  try{
    const ctrl=new AbortController(),timeout=setTimeout(()=>ctrl.abort(),9000);
    let response;
    try{response=await fetch('http://127.0.0.1:8765/'+(phrase?'phrase':'predict'),{
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({samples:Array.from(pcm),sample_rate:16000,profile:selectedProfile,
        ...(phrase?{extra_phrases:extraPhrases,free_form:mode==='FREE'}:{})}),signal:ctrl.signal});
    }finally{clearTimeout(timeout);}
    if(!response.ok)throw new Error('Local engine HTTP '+response.status);
    const result=await response.json();
    await chrome.runtime.sendMessage({type:phrase?'PHRASE_RESULT':'PREDICTION',result});
    lastError='';
  }catch(e){
    lastError=String(e.message||e);
    if(Date.now()-lastErrorAt>15000){lastErrorAt=Date.now();
      chrome.runtime.sendMessage({type:'ENGINE_ERROR',message:lastError}).catch(()=>{});}
  }finally{busy=false;}
}
async function start(m){
  if(active)return {ok:true};
  mode=['PHRASE','FREE'].includes(m.mode)?m.mode:'CNN';selectedProfile=m.profile==='personal'?'personal':'general';
  extraPhrases=Array.isArray(m.extra_phrases)?m.extra_phrases.slice(0,50):[];
  try{
    const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),3000);
    let response;try{response=await fetch('http://127.0.0.1:8765/health',{signal:ctrl.signal})}finally{clearTimeout(timer)}
    if(!response.ok)throw new Error('Server HTTP '+response.status);
    const data=await response.json();
    if(!data.model_loaded)throw new Error('Keyword model missing');
    if(selectedProfile==='personal'&&!data.personal_model_loaded)throw new Error('Personal CNN not installed; use general model.');
    if(mode!=='CNN'&&!data.phrase_model_installed){
      throw new Error('Offline phrase model missing. Run INSTALL_OFFLINE_PHRASES_WINDOWS.bat.');}
    stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true},video:false});
    audioCtx=new AudioContext(); source=audioCtx.createMediaStreamSource(stream);
    processor=audioCtx.createScriptProcessor(4096,1,1);
    buffers=[];recent=[];utterance=[];speaking=false;quietFrames=0;active=true;
    processor.onaudioprocess=(event)=>{
      if(!active)return;
      if(Date.now()<muteUntil){recent=[];utterance=[];speaking=false;quietFrames=0;return;}
      const frame=new Float32Array(event.inputBuffer.getChannelData(0));
      const rate=audioCtx.sampleRate;
      // Both engines use utterance endpoints; avoids splitting a word across 1-second windows.
      // Simple energy endpointing for Vosk phrase mode, not production-grade VAD.
      const rms=Math.sqrt(frame.reduce((s,x)=>s+x*x,0)/frame.length);
      if(Date.now()-lastVisual>120){lastVisual=Date.now();chrome.runtime.sendMessage({target:'vp-visual',type:'VP_AUDIO_LEVEL',level:Math.min(1,rms*9),active:true}).catch(()=>{});}
      const audible=rms>0.009;
      recent.push(frame);if(recent.length>4)recent.shift(); // short pre-roll
      if(!speaking && audible){speaking=true;utterance=[...recent];quietFrames=0;return;}
      if(!speaking)return;
      utterance.push(frame);
      if(audible)quietFrames=0;else quietFrames++;
      const samples=utterance.reduce((n,a)=>n+a.length,0);
      const enough=samples>=Math.round(rate*.35);
      const ended=quietFrames*frame.length>=rate*.45;
      const tooLong=samples>=rate*4.2;
      if((ended && enough)||tooLong){
        const captured=join(utterance).slice(0,Math.round(rate*4.8));
        speaking=false;utterance=[];quietFrames=0;recent=[];
        const segment=resample(captured,rate);
        infer(mode==='CNN'?pickWordWindow(segment):segment,mode!=='CNN');
      }
    };
    source.connect(processor);processor.connect(audioCtx.destination);
    return {ok:true};
  }catch(e){await stop();return {ok:false,error:String(e.message||e)};}
}
async function stop(){active=false;chrome.runtime.sendMessage({target:'vp-visual',type:'VP_AUDIO_LEVEL',level:0,active:false}).catch(()=>{});buffers=[];recent=[];utterance=[];speaking=false;
  try{processor?.disconnect();source?.disconnect();stream?.getTracks().forEach(x=>x.stop());}catch(_){}
  try{await audioCtx?.close()}catch(_){}
  processor=null;source=null;stream=null;audioCtx=null;return {ok:true};
}
chrome.runtime.onMessage.addListener((m,s,send)=>{
  if(m.target!=='offscreen')return false;
  if(m.type==='START')start(m).then(send).catch(e=>send({ok:false,error:String(e)}));
  if(m.type==='STOP')stop().then(send);
  if(m.type==='PAUSE_FOR_TTS'){muteUntil=Date.now()+Math.min(10000,Number(m.duration)||3000);recent=[];utterance=[];speaking=false;send({ok:true});}
  if(m.type==='HEALTH')send({active,mode,lastError});
  return true;
});
