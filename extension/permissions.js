document.getElementById('grant').onclick=async()=>{
const s=document.getElementById('status');
try{const stream=await navigator.mediaDevices.getUserMedia({audio:true});stream.getTracks().forEach(x=>x.stop());s.textContent='Permission granted. Now start the local API and enable listening in the popup.'}
catch(e){s.textContent='Permission failed: '+e.message;}
};
