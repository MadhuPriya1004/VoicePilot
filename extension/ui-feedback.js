// Shared visible, non-blocking notifications for VoicePilot's own pages.
window.VoicePilotToast=(title,detail='',level='info')=>{
 let host=document.getElementById('vp-ui-toast');
 if(!host){
   host=document.createElement('div');host.id='vp-ui-toast';
   host.style.cssText='position:fixed;top:18px;right:18px;z-index:999999;display:flex;flex-direction:column;gap:9px;align-items:flex-end;pointer-events:none;';
   document.body.appendChild(host);
 }
 const panel=document.createElement('div');
 panel.style.cssText='min-width:215px;max-width:330px;padding:12px 14px;border-radius:11px;color:#f3fbff;background:#10253c;border:1px solid #4e7184;border-left:5px solid '+(level==='error'?'#ff7d87':level==='warn'?'#ffc56d':'#55e6c0')+';box-shadow:0 9px 30px #0008;font:14px/1.4 system-ui,sans-serif;';
 panel.setAttribute('role','status');
 const h=document.createElement('div');h.textContent=title;h.style.fontWeight='750';
 const sub=document.createElement('div');sub.textContent=detail;sub.style.cssText='font-size:12px;color:#cbddec;margin-top:3px';
 panel.append(h,sub);host.prepend(panel);
 while(host.children.length>3)host.lastChild.remove();
 setTimeout(()=>panel.remove(),3400);
};
chrome.runtime.onMessage.addListener((m,s,send)=>{
 if(m.type!=='VP_NOTICE')return false;
 window.VoicePilotToast(m.notice.title,m.notice.detail,m.notice.level);
 send({shown:true});return false;
});
