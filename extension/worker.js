importScripts('phrase-rules.js');
// VoicePilot v2.0 — named wake session, private local memory, slides, playback guards.
// Phrase mode is Vosk offline; the trained CNN remains a separate mode.
const COMMANDS = new Set(['yes','no','up','down','stop','go','next_tab','previous_tab','next_slide','previous_slide','search_google','open_calendar','weather','calculator']);
const SESSION_IDLE_MS = 180000; // 3 minutes since the LAST recognised command; not per command
let lastVoicePhrase={text:'',at:0};
let opening = null;
let lastExecuted = { word:'', at:0 };
let lastWarning = { reason:'', at:0 };
let armedUntil=0;
// A GO request can remain pending while the site starts playback. Prevent a
// second VoicePilot video command from issuing PAUSE during that short window.
let videoCommandBusy=false;
let videoCommandGuardUntil=0;

async function ensureOffscreen() {
  if (opening) return opening;
  opening = (async () => {
    const found = await chrome.runtime.getContexts({ contextTypes:['OFFSCREEN_DOCUMENT'] });
    if (!found.length) await chrome.offscreen.createDocument({
      url:'offscreen.html', reasons:['USER_MEDIA'],
      justification:'Capture microphone only while VoicePilot is switched on.'
    });
  })();
  try { await opening; } finally { opening = null; }
}
async function stopOffscreen() {
  try { await chrome.runtime.sendMessage({target:'offscreen',type:'STOP'}); } catch (_) {}
  try { await chrome.offscreen.closeDocument(); } catch (_) {}
}
const getState = () => chrome.storage.local.get({
  listening:false, mode:'PHRASE', requireWake:true, phraseAliases:DEFAULT_ALIASES, last:'No command yet',
  eventHistory:[], saveHistory:false, autoActions:false, lastPrediction:null,
  personalAssist:false, spokenGuidance:false, personalModel:false, profileName:'Parent',
  assistantName:'VoicePilot', userName:'', rememberNames:false, desktopSlides:false
});

async function sessionExpiry(){const session=await chrome.storage.session.get({armedUntil:0});return session.armedUntil||0;}
async function armSession(){const until=Date.now()+SESSION_IDLE_MS;await chrome.storage.session.set({armedUntil:until});return until;}
async function endSession(){await chrome.storage.session.set({armedUntil:0});}

async function activeTab() {
  const [tab] = await chrome.tabs.query({active:true,currentWindow:true});
  return tab || null;
}

// Display a 3-second accessible toast without blocking scroll/playback.
// This is injected on an approved webpage; we do not read page content.
function onPageToast(notice) {
  const key='__voicepilot_toast_v02';
  let host=document.getElementById(key);
  if(!host){
    host=document.createElement('div');host.id=key;
    host.style.cssText='position:fixed;right:18px;top:18px;z-index:2147483647;pointer-events:none;';
    (document.body||document.documentElement).appendChild(host);
    const shadow=host.attachShadow({mode:'open'});
    const style=document.createElement('style');
    style.textContent=`.stack{display:flex;flex-direction:column;align-items:flex-end;gap:10px} .note{font:500 14px/1.4 system-ui,sans-serif;color:#edf9ff;box-sizing:border-box;min-width:225px;max-width:360px;padding:12px 15px;background:#0e1d30;border:1px solid #435a6d;border-left:5px solid #49dcc3;border-radius:12px;box-shadow:0 12px 34px #0007;animation:vp-in .18s ease-out;overflow-wrap:anywhere;} .note.warn{border-left-color:#f9be6d}.note.error{border-left-color:#f98689}.title{font-weight:800;font-size:14px}.detail{color:#c7d6e7;font-size:12px;margin-top:2px} @keyframes vp-in{from{opacity:0;transform:translateY(-8px)}to{opacity:1;transform:translateY(0)}}`;
    shadow.appendChild(style);
    const stack=document.createElement('div');stack.className='stack';stack.setAttribute('aria-live','polite');
    shadow.appendChild(stack);
    // closed shadow data must be held in an associated property in the script world.
    
  }
  const stack=host.shadowRoot?.querySelector('.stack');
  if(!stack)return;
  const n=document.createElement('div');n.className='note '+(notice.level||'info');
  n.setAttribute('role','status');
  const title=document.createElement('div');title.className='title';title.textContent=notice.title;
  const detail=document.createElement('div');detail.className='detail';detail.textContent=notice.detail||'';
  n.append(title,detail);stack.prepend(n);
  while(stack.childElementCount>3)stack.lastElementChild.remove();
  setTimeout(()=>n.remove(),3400);
}

async function notifyBrowser(notice) {
  const tab=await activeTab();
  let shown=false;
  if(tab?.url?.startsWith('chrome-extension://')) {
    try { const res=await chrome.runtime.sendMessage({type:'VP_NOTICE',notice}); shown=Boolean(res?.shown); } catch(_) {}
  } else if(tab?.id && /^https?:/.test(tab.url||'')) {
    try {
      await chrome.scripting.executeScript({
        target:{tabId:tab.id},func:onPageToast,args:[notice]
      });
      shown=true;
    } catch(_) { /* Site permission missing or page cannot be injected. */ }
  }
  // State/errors use OS alerts; unsupported sites fall back to OS alerts.
  if(notice.native || !shown) {
    try { await chrome.notifications.create({
      type:'basic', iconUrl:'icons/icon128.png', title:notice.title,
      message:notice.detail||notice.title, priority:0
    }); } catch(_) {}
  }
}

// Spoken guidance is optional and locally configured. Stop microphone processing
// during speech so the assistant does not hear its own voice as a command.
async function say(message, forced=false) {
  const settings=await getState();
  if(!settings.spokenGuidance && !forced) return;
  const txt=String(message||'').slice(0,180);
  if(!txt)return;
  const milliseconds=Math.min(9000,Math.max(2300,txt.split(/\s+/).length*430));
  try { await chrome.runtime.sendMessage({target:'offscreen',type:'PAUSE_FOR_TTS',duration:milliseconds}); } catch(_){}
  try {chrome.tts.stop();chrome.tts.speak(txt,{rate:0.86,enqueue:false});}catch(_){}
}
function numberFromSpeech(value){
  const small={zero:0,one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9,ten:10,eleven:11,twelve:12,thirteen:13,fourteen:14,fifteen:15,sixteen:16,seventeen:17,eighteen:18,nineteen:19,twenty:20,thirty:30,forty:40,fifty:50,sixty:60,seventy:70,eighty:80,ninety:90};
  if(/^\d{1,5}$/.test(value))return Number(value);
  const parts=value.trim().split(/[\s-]+/);if(parts.length>2||parts.some(x=>!(x in small)))return null;
  return parts.reduce((a,b)=>a+small[b],0);
}
function speechUtility(transcript){
  const t=tidy(transcript);
  const search=t.match(/^(?:search google for|google search for|search for) (.{2,80})$/);
  if(search)return {action:'search_google',query:search[1]};
  if(/^(?:open google|google search)$/.test(t))return {action:'search_google',query:''};
  if(/^(?:open calendar|my calendar|check calendar)$/.test(t))return {action:'open_calendar'};
  if(/^(?:weather today|check weather|what is the weather today)$/.test(t))return {action:'weather'};
  const expr=t.match(/^(?:(?:what is|calculate) )?([\w ]{1,25}) (plus|minus|times|multiplied by|divided by) ([\w ]{1,25})$/);
  if(expr){const a=numberFromSpeech(expr[1]),b=numberFromSpeech(expr[3]);
    if(a===null||b===null)return null;
    if(expr[2]==='divided by'&&b===0)return {error:'Cannot divide by zero'};
    const answer=expr[2]==='plus'?a+b:expr[2]==='minus'?a-b:expr[2]==='divided by'?a/b:a*b;
    return {action:'calculator',answer:Number(answer.toFixed(5))};
  }
  return null;
}

async function announce(title,detail,level='info',extra={},native=false) {
  const evt={ timestamp:new Date().toISOString(),title,detail,level,
    command:extra.command||null,confidence:extra.confidence??null,
    action:extra.action||null,source:extra.source||null };
  const state=await getState();
  const change={last:`${title}${detail?' · '+detail:''}`,lastEvent:evt};
  if(state.saveHistory) change.eventHistory=[evt,...state.eventHistory].slice(0,60);
  await chrome.storage.local.set(change);
  await notifyBrowser({...evt,native});
  if(extra.action && level!=='error')await say(detail || title);
  return evt;
}

async function warnOccasionally(reason,detail,source='CNN') {
  const now=Date.now();
  if(lastWarning.reason===reason && now-lastWarning.at<9500)return;
  lastWarning={reason,at:now};
  await announce(reason,detail,'warn',{source});
}

async function dispatch(word,source='manual',confidence=null,details={}) {
  const w=String(word||'').toLowerCase().trim();
  if(!COMMANDS.has(w)) {
    await warnOccasionally('Command rejected','Unrecognised word; no browser action',source);
    return {accepted:false,reason:'Unknown command'};
  }
  if((source==='CNN'||source==='Vosk') && Date.now()-lastExecuted.at<1600) {
    return {accepted:false,reason:'Cooldown active'};
  }
  if((w==='go'||w==='stop') && (videoCommandBusy ||
      ((source==='CNN'||source==='Vosk') && Date.now()<videoCommandGuardUntil))) {
    return {accepted:false,reason:'Video command cooldown; avoiding conflicting play/pause requests'};
  }
  const tab=await activeTab();
  if(['search_google','open_calendar','weather','calculator'].includes(w)){
    if(w==='calculator'){const answer=details.answer;
      if(!Number.isFinite(answer))return {accepted:false,reason:'Please speak a simple calculation'};
      await announce('Calculation complete','The answer is '+answer,'info',{command:w,source,action:'Calculation complete'});
      lastExecuted={word:w,at:Date.now()}; return {accepted:true,action:'Answer: '+answer};}
    const url=w==='open_calendar'?'https://calendar.google.com/':
      w==='weather'?'https://www.google.com/search?q=weather+today':
      'https://www.google.com/search?q='+encodeURIComponent(details.query||'');
    await chrome.tabs.create({url});lastExecuted={word:w,at:Date.now()};
    await announce('Opened '+w.replace('_',' '),w==='open_calendar'?'Calendar opened; no private events were read.':
      w==='weather'?'Opened weather results.':'Opened Google search.','info',{command:w,source,action:'New tab opened'});
    return {accepted:true,action:'New tab opened'};
  }
  if(w==='next_tab' || w==='previous_tab') {
    const tabs=await chrome.tabs.query({currentWindow:true});
    const ordered=tabs.filter(x=>!x.pinned).sort((a,b)=>a.index-b.index);
    const at=ordered.findIndex(x=>x.active);
    if(at<0 || ordered.length<2)return {accepted:false,reason:'No other regular tab to switch to'};
    const next=ordered[(at+(w==='next_tab'?1:-1)+ordered.length)%ordered.length];
    await chrome.tabs.update(next.id,{active:true});
    lastExecuted={word:w,at:Date.now()};
    await announce('Tab changed',w==='next_tab'?'Next browser tab':'Previous browser tab','info',{command:w,source,action:'Tab changed'});
    return {accepted:true,action:'Tab changed'};
  }
  // Native PowerPoint control is intentionally opt-in and only supported on
  // Windows with the local COM companion enabled. No generic OS key injection.
  if(w==='next_slide'||w==='previous_slide') {
    const st=await getState();
    if(st.desktopSlides){
      try{
        const res=await fetch('http://127.0.0.1:8765/desktop/slide',{
          method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({direction:w==='next_slide'?'next':'previous'})
        });
        const info=await res.json();
        if(info.ok){lastExecuted={word:w,at:Date.now()};await announce('PowerPoint slide',info.message,'info',{command:w,source,action:info.message});return {accepted:true,action:info.message};}
        return {accepted:false,reason:info.error||'PowerPoint companion not ready'};
      }catch(e){return {accepted:false,reason:'PowerPoint companion unavailable: '+e.message};}
    }
  }
  if(!tab?.id) {
    await warnOccasionally('Action unavailable','No active Chrome tab',source);
    return {accepted:false,reason:'No active tab'};
  }
  if(tab.url?.startsWith(chrome.runtime.getURL('gallery.html'))) {
    try {
      const result=await chrome.runtime.sendMessage({type:'GALLERY_ACTION',word:w});
      const action=result?.action||'Gallery did not respond';
      const success=Boolean(result?.ok);
      if(success) lastExecuted={word:w,at:Date.now()};
      await announce(success?`${w.toUpperCase()} recognised`:'Action not performed',action,success?'info':'warn',{command:w,source,confidence,action});
      return {accepted:success,action,reason:success?undefined:action};
    } catch(e){
      await announce('Gallery error',e.message,'error',{command:w,source});
      return {accepted:false,reason:e.message};
    }
  }
  if(!/^https?:/.test(tab.url||'')) {
    const reason='Open a normal webpage or the VoicePilot gallery';
    await warnOccasionally('Page not supported',reason,source);
    return {accepted:false,reason};
  }
  try {
    const sitePattern=new URL(tab.url).origin+'/*';
    if(!await chrome.permissions.contains({origins:[sitePattern]})) {
      return {accepted:false,reason:'Website permission missing. Open VoicePilot and select Allow this site.'};
    }
    // Reserve the action before awaiting play(): previously a second voice
    // transcript could send STOP while the first GO was still pending.
    if(w==='go'||w==='stop') {
      videoCommandBusy=true;
      videoCommandGuardUntil=Date.now()+2700;
      lastExecuted={word:w,at:Date.now()};
    }
    const results=await chrome.scripting.executeScript({target:{tabId:tab.id},func:async(cmd)=>{
      const candidates=[...document.querySelectorAll('video')];
      const video=candidates.find(v=>v.classList?.contains('html5-main-video')) ||
        candidates.sort((a,b)=>{
          const ar=a.getBoundingClientRect(),br=b.getBoundingClientRect();
          return br.width*br.height-ar.width*ar.height;
        })[0];
      if(cmd==='next_slide'||cmd==='previous_slide'){
        // Web presentation viewers vary. Prefer visible named controls and
        // never click an unrelated website's "Next" button.
        const host=location.hostname;
        if(!/(docs\.google\.com|slides\.google\.com|powerpoint|office\.com|officeapps\.live\.com|onedrive\.live\.com|localhost|127\.0\.0\.1)/i.test(host))
          return {ok:false,action:'Slide controls work in supported web presentations. Enable the optional Windows companion for desktop PowerPoint.'};
        const next=cmd==='next_slide';
        const words=next?/(next slide|next page|forward slide|navigate next)/i:/(previous slide|previous page|back slide|navigate previous)/i;
        const controls=[...document.querySelectorAll('button,[role="button"],[aria-label],[title]')];
        const target=controls.find(el=>{
          const r=el.getBoundingClientRect(),text=[el.getAttribute('aria-label'),el.getAttribute('title'),el.getAttribute('data-tooltip')].join(' ');
          return r.width>0 && r.height>0 && words.test(text);
        });
        if(target){target.click();return {ok:true,action:next?'Next web slide requested':'Previous web slide requested'};}
        // Synthetic keys may be ignored by Google Slides/PowerPoint Online;
        // do not falsely report success when no explicit control was found.
        return {ok:false,action:'No accessible slide button detected in this viewer. Use full-screen presentation and try again.'};
      }
      if(cmd==='go') {
        if(!video)return {ok:false,action:'No HTML5 video found'};
        if(!video.paused&&!video.ended)return {ok:true,action:'Video already playing'};
        // YouTube has its own internal state machine. Click its actual button
        // when available so our action agrees with the player, then verify.
        if(/(^|\.)youtube\.com$/.test(location.hostname)){
          const btn=document.querySelector('.ytp-play-button');
          if(btn){btn.click();await new Promise(r=>setTimeout(r,280));
            if(!video.paused)return {ok:true,action:'YouTube video playing'};}
        }
        // A previously queued pause (or site player transition) can interrupt
        // the first play() promise. Retry once, never loop indefinitely.
        for(let attempt=0;attempt<2;attempt++) {
          try {
            await video.play();
            if(!video.paused)return {ok:true,action:'Video playing'};
            if(attempt===0)await new Promise(resolve=>setTimeout(resolve,350));
          }catch(e){
            const message=String(e?.message||e);
            const interrupted=/interrupted by a call to pause/i.test(message);
            if(interrupted && attempt===0) {
              await new Promise(resolve=>setTimeout(resolve,350));
              continue;
            }
            return {ok:false,action:interrupted?
              'Video play interrupted by another pause. Stop microphone listening and test manual GO.':
              `Playback blocked: ${message}`};
          }
        }
        return {ok:false,action:'Video remained paused after the play request. Try with microphone OFF.'};
      }
      if(cmd==='stop'){
        if(!video)return {ok:false,action:'No HTML5 video found'};
        if(video.paused)return {ok:true,action:'Video already paused'};
        if(/(^|\.)youtube\.com$/.test(location.hostname)){
          const btn=document.querySelector('.ytp-play-button');
          if(btn){btn.click();await new Promise(r=>setTimeout(r,180));if(video.paused)return {ok:true,action:'YouTube video paused'};}
        }
        video.pause();return {ok:true,action:'Video paused'};
      }
      if(cmd==='up' || cmd==='down'){
        // On some websites the scrollable region is inside the main page.
        // Prefer the real document scrollbar, then look for a visible nested scroller.
        const doc=document.scrollingElement;
        let scroller=(doc && doc.scrollHeight>doc.clientHeight+20)?doc:null;
        if(!scroller){
          const candidates=[...document.querySelectorAll('main,[role=main],article,section,[class*=scroll],[style*=overflow]')];
          scroller=candidates.filter(el=>{
            const style=getComputedStyle(el),box=el.getBoundingClientRect();
            return el.scrollHeight>el.clientHeight+70 && box.height>180 &&
              ['auto','scroll','overlay'].includes(style.overflowY);
          }).sort((a,b)=>b.getBoundingClientRect().height-a.getBoundingClientRect().height)[0] || null;
        }
        if(!scroller) return {ok:false,action:'No scrollable page area found'};
        const amount=Math.max(220,Math.round((scroller.clientHeight||innerHeight)*0.73));
        scroller.scrollBy({top:(cmd==='up'?-amount:amount),behavior:'smooth'});
        return {ok:true,action:cmd==='up'?'Scrolling up':'Scrolling down'};
      }
      return {ok:false,action:`${cmd.toUpperCase()} recognised — not mapped on this page`};
    },args:[w]});
    const action=results?.[0]?.result?.action||'No result returned';
    const success=Boolean(results?.[0]?.result?.ok);
    if(success && w!=='go' && w!=='stop') lastExecuted={word:w,at:Date.now()};
    await announce(success?`${w.toUpperCase()} recognised`:'Action not performed',action,success?'info':'warn',{command:w,source,confidence,action});
    return {accepted:success,action,reason:success?undefined:action};
  } catch(e) {
    const reason='Browser action failed: '+String(e.message||e);
    await warnOccasionally('Browser action failed',reason,source);
    return {accepted:false,reason};
  } finally {
    if(w==='go'||w==='stop')videoCommandBusy=false;
  }
}

chrome.runtime.onMessage.addListener((m,s,send)=>{
  if(m.target==='offscreen' || m.target==='vp-visual' || m.type==='GALLERY_ACTION' || m.type==='VP_NOTICE') return false;
  (async()=>{
    if(m.type==='STATE'){
      const state=await getState();
      if(state.listening){
        const contexts=await chrome.runtime.getContexts({contextTypes:['OFFSCREEN_DOCUMENT']});
        if(!contexts.length){await chrome.storage.local.set({listening:false});state.listening=false;}
      }
      state.sessionExpiresAt=await sessionExpiry();
      state.sessionActive=state.sessionExpiresAt>Date.now();
      return state;
    }
    if(m.type==='START'){
      try {
        await ensureOffscreen();
        const selected=await getState();
        const result=await chrome.runtime.sendMessage({target:'offscreen',type:'START',mode:selected.mode,profile:selected.personalModel?'personal':'general',extra_phrases:[...new Set([...phraseGrammar(aliasesFor(selected)),...['what is my name','my name is priya','my name is madhu priya']])]});
        if(result?.ok){
          await chrome.storage.local.set({listening:true});
          await chrome.action.setBadgeText({text:'ON'});
          await chrome.action.setBadgeBackgroundColor({color:'#0C9F83'});
          await announce('VoicePilot listening','Microphone ON · '+(selected.mode==='CNN'?'local keyword model':'offline speech')+' mode','info',{},true);
          await say('VoicePilot is listening. Please speak after the tone.');
        } else {
          await stopOffscreen();
          await announce('Listening unavailable',result?.error||'Microphone could not start','error',{},true);
        }
        return result;
      }catch(e){
        await stopOffscreen();
        await announce('Listening unavailable',e.message,'error',{},true);
        return {ok:false,error:e.message};
      }
    }
    if(m.type==='STOP'){
      await stopOffscreen();await endSession();await chrome.storage.local.set({listening:false});
      await chrome.action.setBadgeText({text:''});
      await announce('VoicePilot stopped','Microphone OFF','info',{},true);await say('VoicePilot has stopped recording.');
      return {ok:true};
    }
    if(m.type==='COMMAND')return dispatch(m.word,m.source||'manual',m.confidence??null);
    if(m.type==='SET_MODE'){
      const mode=['CNN','PHRASE','FREE'].includes(m.mode)?m.mode:'CNN';
      const state=await getState();
      if(state.listening)return {ok:false,error:'Stop listening before switching recognition mode.'};
      armedUntil=0;await endSession();
      await chrome.storage.local.set({mode,lastPrediction:null,last:'Mode changed to '+mode});
      return {ok:true,mode};
    }
    if(m.type==='SET_REQUIRE_WAKE'){
      const state=await getState();
      if(state.listening)return {ok:false,error:'Stop listening before switching wake-word mode.'};
      await chrome.storage.local.set({requireWake:!!m.enabled});
      await endSession();
      return {ok:true};
    }
    if(m.type==='SET_ALIASES'){
      const aliases=m.aliases;
      if(!aliases || typeof aliases!=='object')return {ok:false,error:'Invalid aliases'};
      const output={}; const used=new Set();
      for(const action of Object.keys(DEFAULT_ALIASES)){
        const arr=aliases[action];
        if(!Array.isArray(arr)||arr.length<1||arr.length>8)return {ok:false,error:'Each action needs 1 to 8 phrases'};
        output[action]=[];
        for(const value of arr){
          const phrase=tidy(value);
          if(phrase.length<2||phrase.length>38||used.has(phrase))return {ok:false,error:'Use unique phrases of 2 to 38 letters'};
          used.add(phrase);output[action].push(phrase);
        }
      }
      const state=await getState();
      if(state.listening)return {ok:false,error:'Stop listening before changing phrases'};
      await chrome.storage.local.set({phraseAliases:output});
      return {ok:true};
    }
    if(m.type==='PHRASE_RESULT'){
      const original=tidy(m.result?.transcript);
      const free=tidy(m.result?.free_transcript);
      const state=await getState();
      if(!state.listening || !['PHRASE','FREE'].includes(state.mode))
        return {accepted:false,reason:'Not listening in offline phrase mode'};
      const aliases=aliasesFor(state);
      const preferred=memoryIntent(free)?free:(original||free);
      const transcript=preferred;
      const parsed=splitWakeAndCommand(transcript,aliases);
      const cmd=parsed.command;
      const alreadyArmed=await sessionExpiry();
      const wakeCommand=matchPhrase(cmd,aliases)==='wake';
      // A wake word may come before a command in a single utterance.
      if(parsed.wake || wakeCommand){
        await armSession();
        if(!cmd||wakeCommand){
          await chrome.storage.local.set({lastPrediction:{transcript,command:'wake',accepted:true},last:'Ready: say your commands without repeating my name'});
          await announce((state.assistantName||'VoicePilot')+' ready','Session active. Give commands; say go to sleep when finished.','info',{source:'Vosk'});
          await say('Ready. What would you like me to do?');
          return {accepted:true,action:'Wake session activated'};
        }
      }
      const canAct=shouldDispatch({requireWake:state.requireWake,armedUntil:alreadyArmed,now:Date.now(),inlineWake:parsed.wake});
      // "Go to sleep" always closes the active session, no webpage action.
      const recognized=matchPhrase(cmd,aliases);
      if(recognized==='sleep' || (cmd==='go to sleep')){
        await endSession();
        await announce('VoicePilot resting','I will only act after you call my name again.','info',{source:'Vosk'});
        await say('Going to sleep.');
        return {accepted:true,action:'Session ended'};
      }
      const memory=memoryIntent(cmd)||memoryIntent(free);
      if(memory){
        if(!canAct) return {accepted:false,reason:'Say '+(state.assistantName||'VoicePilot')+' first to start a session'};
        if(memory.type==='recall'){
          const answer=state.userName?`Your name is ${state.userName}.`:'I have not saved your name yet.';
          await announce('Local memory',answer,'info',{source:'Vosk'});await say(answer,true);
          await armSession();return {accepted:true,action:answer};
        }
        if(memory.type==='forget'){
          await chrome.storage.local.set({userName:''});
          await announce('Local memory cleared','Your saved name has been cleared.','info',{source:'Vosk'});
          await armSession();return {accepted:true,action:'Saved name cleared'};
        }
        if(!state.rememberNames)return {accepted:false,reason:'Turn on Remember names on this device before saving personal information.'};
        const name=cleanPersonName(memory.value);
        if(!name)return {accepted:false,reason:'I could not safely recognise that name; enter it in Profile settings.'};
        if(memory.type==='name'){
          await chrome.storage.local.set({userName:name});
          await announce('Name saved locally','Nice to meet you, '+name+'.','info',{source:'Vosk'});
          await say('Nice to meet you, '+name+'.');await armSession();
          return {accepted:true,action:'Name saved locally'};
        }
        if(memory.type==='assistant'){
          await chrome.storage.local.set({assistantName:name});
          await announce('Assistant name changed','You can now call me '+name+'. Restart listening to update the offline word list.','info',{source:'Vosk'});
          await armSession();return {accepted:true,action:'Assistant name updated'};
        }
      }
      const utility=speechUtility(cmd);
      const match=recognized || utility?.action || null;
      await chrome.storage.local.set({
        lastPrediction:{command:match||'unknown',confidence:null,accepted:!!match,
          at:new Date().toISOString(),transcript:transcript||'[not recognised]'},
        last:transcript?`Heard: ${transcript} · ${match||'unmapped'}`:'Nothing recognised'
      });
      if(!match) return {accepted:false,reason:utility?.error||'Phrase not mapped'};
      if(!canAct){
        return {accepted:false,reason:'Activation required. Say Hello '+(state.assistantName||'VoicePilot')+'.'};
      }
      if(!state.autoActions){
        await announce('Voice command detected',`Heard: ${transcript}. Preview only; automatic actions are OFF.`,
          'info',{command:match,source:'Vosk'});
        await armSession();
        return {accepted:false,reason:'Preview only. Turn ON automatic actions.'};
      }
      // Repeated duplicate transcripts can arise when a speaker pauses.
      const stamp=Date.now();
      if(lastVoicePhrase.text===cmd && stamp-lastVoicePhrase.at<1700)
        return {accepted:false,reason:'Duplicate audio segment ignored'};
      lastVoicePhrase={text:cmd,at:stamp};
      const answer=await dispatch(match,'Vosk',null,utility||{});
      // Keep the session open after each command. Users need not say Hello
      // repeatedly; they should say Go to sleep to disarm deliberately.
      if(answer.accepted) await armSession();
      return answer;
    }
    if(m.type==='PREDICTION'){
      const result=m.result||{};
      const command=String(result.command||'unknown');
      const confidence=Number(result.confidence)||0;
      const accepted=Boolean(result.accepted);
      const seenAt=new Date().toISOString();
      const previous=await getState();
      if(!previous.listening||previous.mode!=='CNN')return {accepted:false,reason:'No active keyword listening session'};
      await chrome.storage.local.set({
        lastPrediction:{command,confidence,accepted,at:seenAt},
        last:accepted?`Heard ${command.toUpperCase()} (${Math.round(confidence*100)}%)`:
          `Detected ${command.toUpperCase()} (${Math.round(confidence*100)}%) · rejected`
      });
      if(!accepted || !COMMANDS.has(command)) return {accepted:false,reason:'Not an accepted command'};
      if(!previous.autoActions) return {accepted:false,reason:'Preview-only mode: no browser action'};
      if(previous.requireWake) return {accepted:false,reason:'Keyword mode cannot hear wake phrases. Select Offline commands or disable Require my name.'};
      return dispatch(command,'CNN',confidence);
    }
    if(m.type==='SET_AUTO_ACTIONS'){
      const enabled=Boolean(m.enabled);
      await chrome.storage.local.set({autoActions:enabled});
      await announce(enabled?'Automatic actions enabled':'Preview-only mode',
        enabled?'Voice predictions can control approved websites. Stop listening anytime.':'Recognised words will not control websites.',
        enabled?'warn':'info',{},true);
      return {ok:true,enabled};
    }
    if(m.type==='ENGINE_ERROR'){
      await warnOccasionally('AI service unavailable',m.message||'Start the local Flask server','CNN');
      return {ok:true};
    }
    if(m.type==='SET_ASSIST'){await chrome.storage.local.set({personalAssist:Boolean(m.enabled)});return {ok:true};}
    if(m.type==='SET_GUIDANCE'){await chrome.storage.local.set({spokenGuidance:Boolean(m.enabled)});
      if(m.enabled)await say('Spoken guidance is now enabled.',true);return {ok:true};}
    if(m.type==='SET_PERSONAL_MODEL'){
      const state=await getState();if(state.listening)return {ok:false,error:'Stop listening before changing the model.'};
      if(m.enabled){try{const r=await fetch('http://127.0.0.1:8765/health');const h=await r.json();
        if(!h.personal_model_loaded)return {ok:false,error:'Personal CNN not trained or installed. General keyword model remains active.'};
      }catch(_){return {ok:false,error:'Start the local server first.'}}}
      await chrome.storage.local.set({personalModel:Boolean(m.enabled)});return {ok:true};
    }
    if(m.type==='SET_PROFILE_NAME'){
      const name=String(m.name||'').trim().slice(0,32);
      if(name.length<2)return {ok:false,error:'Profile name must be 2–32 characters'};
      await chrome.storage.local.set({profileName:name});return {ok:true};
    }
    if(m.type==='SET_USER_NAME'){
      const name=m.name?cleanPersonName(m.name):'';
      const preferences=await getState();
      if(name && !preferences.rememberNames)return {ok:false,error:'First enable Remember names on this computer.'};
      if(m.name && !name)return {ok:false,error:'Use a short name with letters only (2-36 characters).'};
      await chrome.storage.local.set({userName:name});return {ok:true,name};
    }
    if(m.type==='SET_ASSISTANT_NAME'){
      const name=cleanPersonName(m.name);
      if(!name)return {ok:false,error:'Use an assistant name of 2-36 letters.'};
      await chrome.storage.local.set({assistantName:name});
      return {ok:true,name,message:'Restart listening to use the new wake phrase.'};
    }
    if(m.type==='SET_REMEMBER_NAMES'){
      await chrome.storage.local.set({rememberNames:!!m.enabled,...(!m.enabled?{userName:''}:{})});return {ok:true};
    }
    if(m.type==='CLEAR_LOCAL_MEMORY'){
      await chrome.storage.local.set({userName:'',eventHistory:[],lastPrediction:null});return {ok:true};
    }
    if(m.type==='SET_DESKTOP_SLIDES'){
      await chrome.storage.local.set({desktopSlides:!!m.enabled});return {ok:true};
    }
    if(m.type==='REPEAT_STATUS'){
      const st=await getState();const spoken=st.listening?'VoicePilot is listening.':'VoicePilot microphone is off.';
      await say(spoken+' '+(st.last||'No recent command.'),true);return {ok:true};
    }
    if(m.type==='SAVE_HISTORY'){
      await chrome.storage.local.set({saveHistory:Boolean(m.enabled)});
      return {ok:true};
    }
    if(m.type==='CLEAR_HISTORY'){
      await chrome.storage.local.set({eventHistory:[]});return {ok:true};
    }
    return {error:'Unknown request'};
  })().then(send).catch(e=>send({ok:false,error:String(e.message||e)}));
  return true;
});
chrome.runtime.onInstalled.addListener(async()=>{
  const old=await chrome.storage.local.get(['phraseAliases']);
  await chrome.storage.local.set({listening:false,autoActions:false,mode:'PHRASE',requireWake:true,phraseAliases:old.phraseAliases||DEFAULT_ALIASES,last:'No command yet',lastPrediction:null});
  await chrome.storage.session.set({armedUntil:0});
  await chrome.action.setBadgeText({text:''});
});
chrome.runtime.onStartup.addListener(async()=>{
  await chrome.storage.local.set({listening:false});
  await chrome.storage.session.set({armedUntil:0});
  await chrome.action.setBadgeText({text:''});
});
