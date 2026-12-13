const names={wake:'Wake phrase',sleep:'Sleep / end session',next_slide:'Next slide',previous_slide:'Previous slide',up:'Scroll up',down:'Scroll down',go:'Play video',stop:'Pause video',next_tab:'Next browser tab',previous_tab:'Previous browser tab',search_google:'Open Google',open_calendar:'Open calendar',weather:'Check weather',calculator:'Calculator'};
const fields=document.getElementById('fields'),status=document.getElementById('status');
let current={...DEFAULT_ALIASES};
function draw(){fields.replaceChildren();for(const [action,label] of Object.entries(names)){
  const l=document.createElement('label');l.textContent=label;
  const input=document.createElement('input');input.id='alias_'+action;input.value=(current[action]||[]).join(', ');
  l.append(input);fields.append(l);
}}
async function init(){const s=await chrome.storage.local.get({phraseAliases:DEFAULT_ALIASES});current=s.phraseAliases;draw()}
document.getElementById('save').onclick=async()=>{
  const aliases={};for(const action of Object.keys(names))aliases[action]=document.getElementById('alias_'+action).value.split(',').map(tidy).filter(Boolean);
  const r=await chrome.runtime.sendMessage({type:'SET_ALIASES',aliases});
  status.textContent=r?.ok?'Saved. Start phrase mode to use your phrases.':(r?.error||'Could not save.');
};
document.getElementById('reset').onclick=()=>{current=DEFAULT_ALIASES;draw();status.textContent='Defaults displayed; click Save phrases to apply.'};
init();
