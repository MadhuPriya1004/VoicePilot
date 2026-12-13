const Rec=window.SpeechRecognition||window.webkitSpeechRecognition;
const log=document.getElementById('log');let rec,enabled=false;
if(!Rec)log.textContent='Web Speech API unavailable in this browser.';
function make(){
 rec=new Rec();rec.lang='en-GB';rec.continuous=true;rec.interimResults=false;
 rec.onresult=async(e)=>{
  for(let i=e.resultIndex;i<e.results.length;i++){
   const phrase=e.results[i][0].transcript.trim().toLowerCase();
   const words=phrase.match(/\b(yes|no|up|down|stop|go)\b/g)||[];
   if(words.length!==1 || phrase.split(/\s+/).length>2){log.textContent=`Rejected: ${phrase}`;window.VoicePilotToast('Speech rejected','No action taken','warn');continue;}
   const r=await chrome.runtime.sendMessage({type:'COMMAND',word:words[0],source:'Chrome Web Speech DEMO'});
   log.textContent=`Heard: ${phrase} → ${r?.action||r?.reason||'not accepted'}`;
  }
 };
 rec.onerror=e=>log.textContent=`Speech recognition error: ${e.error}`;
 rec.onend=()=>{if(enabled){try{rec.start()}catch(e){log.textContent=e.message}}};
}
document.getElementById('start').onclick=()=>{if(!Rec)return;enabled=true;if(!rec)make();try{rec.start();log.textContent='Listening (browser speech demo)...';window.VoicePilotToast('Browser speech demo started','This is not the trained keyword model')}catch(e){log.textContent=e.message}};
document.getElementById('stop').onclick=()=>{enabled=false;rec?.stop();log.textContent='Stopped';window.VoicePilotToast('Browser speech demo stopped','Microphone stopped')};
