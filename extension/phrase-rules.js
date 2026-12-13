// VoicePilot 2.0: offline speech patterns and safe normalisation.
// Do not include short generic wake words ("hi", "hello") by default.
const DEFAULT_ALIASES = Object.freeze({
  wake: ['hello voicepilot','hello voice pilot','hey voicepilot','hey voice pilot','activate voicepilot','activate voice pilot'],
  sleep: ['go to sleep','voicepilot sleep','sleep voicepilot'],
  up: ['scroll up','move up','page up','up'],
  down: ['scroll down','move down','page down','down'],
  go: ['play video','play','resume video','go'],
  stop: ['pause video','pause','stop video','stop'],
  next_tab: ['next tab','switch to next tab','next browser tab'],
  previous_tab: ['previous tab','previous browser tab','back tab'],
  next_slide: ['next slide','advance slide','slide next','slide down'],
  previous_slide: ['previous slide','back slide','slide back','slide up'],
  search_google: ['open google','google search'],
  open_calendar: ['open calendar','my calendar'],
  weather: ['check weather','weather today'],
  calculator: ['open calculator','calculator']
});
function tidy(text) {return String(text||'').toLowerCase().replace(/[^a-z0-9 ]/g,' ').replace(/\s+/g,' ').trim();}
function wakePhrases(name='VoicePilot') {
  const n=tidy(name).slice(0,24)||'voicepilot';
  return [...new Set([`hello ${n}`,`hey ${n}`,`activate ${n}`,...DEFAULT_ALIASES.wake])];
}
function aliasesFor(state={}){
  const stored=state.phraseAliases||{};
  const result={};
  for(const [key,phrases] of Object.entries(DEFAULT_ALIASES)){
    const supplied=Array.isArray(stored[key])&&stored[key].length ? stored[key] : phrases;
    result[key]=[...new Set(supplied.map(tidy).filter(Boolean))];
  }
  result.wake=[...new Set([...wakePhrases(state.assistantName||'VoicePilot'),...result.wake])];
  return result;
}
function matchPhrase(text,aliases=DEFAULT_ALIASES) {
  const t=tidy(text);if(!t)return null;
  for(const [action,list] of Object.entries(aliases)){
    if(!Object.prototype.hasOwnProperty.call(DEFAULT_ALIASES,action))continue;
    if((Array.isArray(list)?list:[]).some(p=>tidy(p)===t))return action;
  }
  return null;
}
function phraseGrammar(aliases){
  return [...new Set(Object.values(aliases||DEFAULT_ALIASES).flat().map(tidy).filter(Boolean))];
}
function splitWakeAndCommand(transcript,aliases){
  const clean=tidy(transcript);
  for(const wake of [...(aliases?.wake||[]),...wakePhrases()].sort((a,b)=>b.length-a.length)){
    const w=tidy(wake);
    if(clean===w)return {wake:true,command:''};
    if(clean.startsWith(w+' '))return {wake:true,command:clean.slice(w.length+1)};
  }
  return {wake:false,command:clean};
}
function memoryIntent(transcript) {
  const t=tidy(transcript);
  const mine=t.match(/^(?:my name is|remember my name is|call me) ([a-z]+(?: [a-z]+){0,2})$/);
  if(mine)return {type:'name',value:mine[1]};
  const theirs=t.match(/^(?:your name is|i will call you|call yourself) ([a-z]+(?: [a-z]+){0,1})$/);
  if(theirs)return {type:'assistant',value:theirs[1]};
  if(['what is my name','what s my name','do you remember my name'].includes(t))return {type:'recall'};
  if(['forget my name','clear my name'].includes(t))return {type:'forget'};
  return null;
}
function cleanPersonName(name){
  const t=tidy(name);if(!/^[a-z]+(?: [a-z]+){0,2}$/.test(t)||t.length<2||t.length>36)return null;
  const reserved=new Set(['down','scroll','stop','pause','next','previous','slide','you','up','go','video']);
  if(t.split(' ').some(w=>reserved.has(w)))return null;
  return t.replace(/\b[a-z]/g,c=>c.toUpperCase());
}
function shouldDispatch({requireWake=true,armedUntil=0,now=Date.now(),inlineWake=false}){
  return !requireWake||inlineWake||armedUntil>now;
}
if(typeof module!=='undefined'&&module.exports){
  module.exports={DEFAULT_ALIASES,tidy,wakePhrases,aliasesFor,matchPhrase,phraseGrammar,splitWakeAndCommand,memoryIntent,cleanPersonName,shouldDispatch};
}
