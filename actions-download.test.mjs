import test from 'node:test';
import assert from 'node:assert/strict';
import {inputLinks,argumentsFor,publicAddress} from './actions-download.mjs';
test('Actions accepts bounded public URLs without reading local server state',async()=>{
 const dns=async()=>[{address:'93.184.216.34'}];
 assert.deepEqual(await inputLinks('https://example.org/a\nhttps://example.org/a',dns),['https://example.org/a']);
 for(const raw of ['', 'file:///etc/passwd','http://127.0.0.1/','http://10.1.1.1/','http://[::1]/','https://user:pass@example.org/','https://example.org:444/']) await assert.rejects(inputLinks(raw,dns));
 await assert.rejects(inputLinks('https://example.org',async()=>[{address:'169.254.169.254'}]));
 await assert.rejects(inputLinks(Array.from({length:6},(_,i)=>'https://example.org/'+i).join('\n'),dns));
 assert.equal(publicAddress('::ffff:127.0.0.1'),false);
});
test('download arguments keep URLs out of shell and output templates',()=>{
 const url='https://example.org/watch?q=$(echo+bad)';
 const args=argumentsFor(url,'720','output',1,'.');
 assert.equal(args.at(-1),url); assert.equal(args.at(-2),'--');
 assert.ok(args.includes('--no-playlist'));assert.ok(args.includes('300M'));
 assert.equal(args[args.indexOf('--playlist-items')+1],'1');
 assert.ok(!args.find(x=>x.startsWith('01-')).includes('example.org'));
 assert.throws(()=>argumentsFor(url,'--exec=bad','output',1,'.'));
});
