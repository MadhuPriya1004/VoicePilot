// VoicePilot v2.0 — simple accessible popup (no inline script / Chrome MV3 CSP).
const $=id=>document.getElementById(id);
const send=async payload=>{try{return await chrome.runtime.sendMessage(payload)}catch(e){return {ok:false,error:String(e.message||e)}}};
const message=t=>{$('message').textContent=t||''};
const shown={};
async function checkServer(){
  const ctrl=new AbortController(), timer=setTimeout(()=>ctrl.abort(),2500);
  try{const response=await fetch('http://127.0.0.1:8765/health',{signal:ctrl.signal,cache:'no-store'});
    const s=await response.json();
    $('api').textContent=s.model_loaded?(s.phrase_model_installed?'● Backend + offline speech ready':'● Keyword model ready; install Vosk'):'○ Keyword model weights unavailable';
    $('desktopSlides').title=s.desktop_slides_enabled?'PowerPoint companion ready':'PowerPoint companion not running';
  }catch(e){$('api').textContent='○ Start the Windows local server';}
  finally{clearTimeout(timer)}
}
async function render(){
 const s=await send({type:'STATE'});
 if(s.error){message(s.error);return;}
 document.querySelector('.masthead').dataset.listening=String(!!s.listening);if(!s.listening)showLevel(0,false);
 $('live').textContent=s.listening?'● Microphone ON':'○ Microphone OFF';
 $('session').textContent=!s.listening?'Not listening':!s.requireWake?'Direct command mode':s.sessionActive?'● Session active — keep speaking':'Waiting for '+(s.assistantName||'VoicePilot');
 $('start').disabled=!!s.listening; $('stop').disabled=!s.listening;
 const flags={mode:s.mode||'PHRASE',wake:!!s.requireWake,auto:!!s.autoActions,
   assist:!!s.personalAssist,guidance:!!s.spokenGuidance,personalModel:!!s.personalModel,
   rememberNames:!!s.rememberNames,desktopSlides:!!s.desktopSlides};
 for(const [id,v] of Object.entries(flags))$(id)[id==='mode'?'value':'checked']=v;
 $('wakeExample').textContent='“Hello '+(s.assistantName||'VoicePilot')+'”';
 for(const [id,v] of Object.entries({assistantName:s.assistantName||'VoicePilot',userName:s.userName||''})){
  if(document.activeElement!==$(id))$(id).value=v;
 }
 $('profileState').textContent=(s.userName?'Profile: '+s.userName+' · ':'')+(s.personalModel?'Personal CNN selected':'General keyword model selected');
 $('status').textContent=s.last||'No action yet';
 const p=s.lastPrediction;
 $('lastPrediction').textContent=p?(p.transcript?`“${p.transcript}” → ${p.command||'unmapped'}`:
   `${p.command||'unknown'} · ${Math.round((p.confidence||0)*100)}%`):'Nothing recognised yet';
}
async function checkSite(){
 const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
 if(!tab?.url||!/^https?:/.test(tab.url)){
  $('siteName').textContent='Open a normal http(s) webpage.';$('allowSite').disabled=true;return;
 }
 const origin=new URL(tab.url).origin+'/*';
 const allowed=await chrome.permissions.contains({origins:[origin]});
 $('allowSite').disabled=false;$('allowSite').textContent=allowed?'Website allowed ✓':'Allow this website';
 $('siteName').textContent=new URL(tab.url).hostname+(allowed?' · permission granted':' · permission needed');
 $('allowSite').onclick=async()=>{
  try{const yes=await chrome.permissions.request({origins:[origin]});message(yes?'Site allowed. Try an action.':'Access declined.');}
  catch(e){message('Permission error: '+e.message)}
  await checkSite();
 };
}
$('start').onclick=async()=>{message('Starting local microphone…');const r=await send({type:'START'});message(r?.ok?'Listening started. Say your wake phrase.':(r.error||'Could not start'));await render()};
$('stop').onclick=async()=>{const r=await send({type:'STOP'});message(r?.ok?'Microphone stopped.':r.error);await render()};
for(const [id,type,value] of [['auto','SET_AUTO_ACTIONS','enabled'],['wake','SET_REQUIRE_WAKE','enabled'],['rememberNames','SET_REMEMBER_NAMES','enabled'],['guidance','SET_GUIDANCE','enabled'],['assist','SET_ASSIST','enabled'],['personalModel','SET_PERSONAL_MODEL','enabled'],['desktopSlides','SET_DESKTOP_SLIDES','enabled']]){
 $(id).onchange=async()=>{const r=await send({type,[value]:$(id).checked});message(r?.ok?(r.message||'Preference saved'):r.error);await render()};
}
$('mode').onchange=async()=>{const r=await send({type:'SET_MODE',mode:$('mode').value});message(r?.ok?'Mode changed':r.error);await render()};
$('saveNames').onclick=async()=>{
 const a=await send({type:'SET_ASSISTANT_NAME',name:$('assistantName').value});
 if(!a.ok){message(a.error);return}
 const u=await send({type:'SET_USER_NAME',name:$('userName').value});
 message(u.ok?'Saved on this computer. Restart listening to use the new wake name.':u.error);await render();
};
$('clearMemory').onclick=async()=>{
 if(!confirm('Clear your saved name, history and previous prediction from VoicePilot?'))return;
 const r=await send({type:'CLEAR_LOCAL_MEMORY'});message(r.ok?'Local memory cleared':r.error);await render();
};
$('family').onclick=()=>chrome.tabs.create({url:chrome.runtime.getURL('family.html')});
$('phraseSettings').onclick=()=>chrome.tabs.create({url:chrome.runtime.getURL('phrase-settings.html')});
$('repeat').onclick=async()=>{const r=await send({type:'REPEAT_STATUS'});message(r.ok?'Spoken status requested':r.error)};
$('gallery').onclick=()=>chrome.tabs.create({url:chrome.runtime.getURL('gallery.html')});
$('refresh').onclick=async()=>{await checkServer();await render();await checkSite()};
$('perm').onclick=()=>chrome.runtime.openOptionsPage();
for(const [action,label] of [['up','SCROLL UP'],['down','SCROLL DOWN'],['go','PLAY'],['stop','PAUSE'],['next_tab','NEXT TAB'],['previous_tab','PREV TAB'],['next_slide','NEXT SLIDE'],['previous_slide','PREV SLIDE']]){
 const b=document.createElement('button');b.textContent=label;
 b.onclick=async()=>{message('Trying '+label+'…');const r=await send({type:'COMMAND',word:action,source:'manual'});message(r.accepted?r.action:(r.reason||r.error||'Not performed'));await render()};
 $('cmds').append(b);
}
chrome.storage.onChanged.addListener((changes,area)=>{if(area==='local'&&(changes.last||changes.lastPrediction||changes.listening||changes.autoActions||changes.assistantName))render().catch(()=>{})});
function showLevel(value,active){const level=Math.max(0,Math.min(1,Number(value)||0));const bars=[...document.querySelectorAll('.vp-level i')];bars.forEach((b,i)=>b.style.height=(4+18*level*(1-Math.abs(i-4.5)/6))+'px');$('levelText').textContent=active?(level>.12?'Voice signal':'Listening · quiet'):'Microphone off';}
chrome.runtime.onMessage.addListener(m=>{if(m.target==='vp-visual'&&m.type==='VP_AUDIO_LEVEL')showLevel(m.level,m.active);return false;});
(async()=>{const prefs=await chrome.storage.local.get(['vpReduceMotion','vpHighContrast']);for(const [id,key,cls] of [['reduceMotion','vpReduceMotion','vp-reduced'],['highContrast','vpHighContrast','vp-contrast']]){const el=$(id);el.checked=!!prefs[key];const apply=()=>document.body.classList.toggle(cls,el.checked);apply();el.onchange=()=>{apply();chrome.storage.local.set({[key]:el.checked});};}})();
$('dockWidget').onclick=async()=>{try{const [tab]=await chrome.tabs.query({active:true,currentWindow:true});if(!tab?.id||!/^https?:/.test(tab.url||''))throw new Error('Open an ordinary webpage first.');await chrome.scripting.executeScript({target:{tabId:tab.id},files:['mic-dock.js']});message('Mic dock shown on this tab.');}catch(e){message('Dock unavailable: '+e.message);}};
checkServer();render();checkSite();
