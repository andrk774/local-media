try {
 const base='http://127.0.0.1:8765';
 const s=await fetch(base+'/api/state').then(r=>r.json());
 const r=await fetch(base+'/api/stop',{method:'POST',headers:{'X-Local-Token':s.token,'Content-Type':'application/json'},body:'{}'});
 if(!r.ok)throw Error('Stop failed');console.log('Service stopped.');
}catch(e){console.log('Service is unavailable or already stopped.');}
