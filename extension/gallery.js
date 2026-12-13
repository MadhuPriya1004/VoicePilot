let entries=[],index=0,playing=false;
const screen=document.getElementById('screen'),status=document.getElementById('status');
function render(){
 screen.replaceChildren();
 if(!entries.length){screen.textContent='Choose photos or a video above.';status.textContent='No media loaded';return;}
 const item=entries[index],el=document.createElement(item.type==='video'?'video':'img');el.src=item.url;
 if(item.type==='video'){el.controls=true;} else{el.alt=item.name;}
 screen.appendChild(el);status.textContent=`${index+1} / ${entries.length} · ${item.name}`;
}
function load(files,type){
 const list=[...files].map(f=>({name:f.name,url:URL.createObjectURL(f),type}));
 entries.push(...list);if(entries.length===list.length)index=0;render();
 if(list.length) window.VoicePilotToast('Media loaded',`${list.length} ${type==='video'?'video(s)':'photo(s)'} ready`);
}
document.getElementById('photos').onchange=e=>load(e.target.files,'image');
document.getElementById('videos').onchange=e=>load(e.target.files,'video');
async function act(w){
 if(!entries.length)return {ok:false,action:'Upload photos or videos first'};
 const el=screen.firstChild;
 if(w==='up'){index=(index-1+entries.length)%entries.length;render();return {ok:true,action:'Previous media shown'};}
 if(w==='down'){index=(index+1)%entries.length;render();return {ok:true,action:'Next media shown'};}
 if(w==='go'){
  if(el.tagName==='VIDEO'){
   try{await el.play();playing=true;return {ok:true,action:'Video playing'};}
   catch(e){return {ok:false,action:'Unable to play video: '+e.message};}
  }
  playing=true;return {ok:true,action:'Photo viewer active'};
 }
 if(w==='stop'){
  playing=false;if(el.tagName==='VIDEO')el.pause();return {ok:true,action:'Playback paused'};
 }
 return {ok:false,action:`${w.toUpperCase()} recognised; no action mapped`};
}
document.querySelectorAll('[data-command]').forEach(b=>b.onclick=async()=>{
 const r=await chrome.runtime.sendMessage({type:'COMMAND',word:b.dataset.command,source:'gallery button'});
 status.textContent=r?.action||r?.reason||'No action';
});
chrome.runtime.onMessage.addListener((m,s,send)=>{
 if(m.type!=='GALLERY_ACTION')return false;
 act(m.word).then(send).catch(e=>send({ok:false,action:e.message}));return true;
});
window.addEventListener('beforeunload',()=>entries.forEach(x=>URL.revokeObjectURL(x.url)));
