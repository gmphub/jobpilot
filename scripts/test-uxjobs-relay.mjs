import assert from 'node:assert/strict';
const originalFetch=globalThis.fetch;const requests=[];
const feeds={
 '/api/export/partner/remote.json':{source:'UX Jobs',source_url:'https://jobs.uxjobs.io/remote/',generated_at:'2026-12-22T12:00:00Z',jobs:[
 {id:'it',title:'Senior UX/UI Designer',company:'Italy Co',location:'Remote',country:'IT',country_name:'Italy',workplace:'Remote',remote:true,url:'https://jobs.uxjobs.io/jobs/it/',on_board:true},
 {id:'us',title:'Product Designer',company:'US Co',location:'Remote',country:'US',country_name:'United States',workplace:'Remote',remote:true,url:'https://jobs.uxjobs.io/jobs/us/',on_board:true},
 {id:'unknown',title:'Content Designer',company:'Unknown Co',location:'Remote',country:'',country_name:'',workplace:'Remote',remote:true,url:'https://jobs.uxjobs.io/jobs/unknown/',on_board:true},
 {id:'pl',title:'UX Designer',company:'Poland Co',location:'Remote job · Poland',country:'PL',country_name:'Poland',workplace:'Remote',remote:true,url:'https://jobs.uxjobs.io/jobs/pl/',on_board:true}]},
 '/api/export/partner/senior-remote.json':{source:'UX Jobs',source_url:'https://jobs.uxjobs.io/senior/',generated_at:'2026-12-22T12:01:00Z',jobs:[
 {id:'it',title:'Senior UX/UI Designer',company:'Italy Co',location:'Remote',country:'IT',country_name:'Italy',workplace:'Remote',remote:true,url:'https://jobs.uxjobs.io/jobs/it/',on_board:true},
 {id:'onsite',title:'UI Designer',company:'London Co',location:'London',country:'GB',country_name:'United Kingdom',workplace:'Onsite',remote:false,url:'https://jobs.uxjobs.io/jobs/onsite/',on_board:true}]},
 '/api/export/partner/latest.json':{source:'UX Jobs',source_url:'https://jobs.uxjobs.io/',generated_at:'2026-12-22T12:02:00Z',jobs:[
 {id:'closed',title:'Product Designer',company:'Closed Co',country:'US',remote:true,url:'https://jobs.uxjobs.io/jobs/closed/',on_board:false},
 {id:'bad',title:'UX Designer',company:'Bad URL',country:'IT',remote:true,url:'https://evil.example/jobs/bad/',on_board:true}]}
};
globalThis.fetch=async(input)=>{const u=new URL(String(input));requests.push(u);assert.equal(u.hostname,'jobs.uxjobs.io');const d=feeds[u.pathname];assert.ok(d);return new Response(JSON.stringify(d),{status:200,headers:{'content-type':'application/json'}});};
try{
 const relay=(await import('../worker/relay.mjs')).default;
 const response=await relay.fetch(new Request('https://relay.test/api/relay/uxjobs'));assert.equal(response.status,200);
 const payload=await response.json();assert.equal(payload.source,'UX Jobs');assert.equal(requests.length,3);
 const byId=new Map(payload.jobs.map(j=>[j.externalId,j]));assert.equal(byId.size,5);
 assert.equal(byId.get('it').remoteScope,'region');assert.equal(byId.get('it').sourceUrl,'https://jobs.uxjobs.io/remote/');
 assert.match(byId.get('it').description,/Metadata-only/);assert.equal(byId.get('us').remoteScope,'country');
 assert.equal(byId.get('unknown').remoteScope,'unknown');assert.equal(byId.get('pl').remoteScope,'country','a Poland-only remote listing is not Europe-wide or Italy-eligible');assert.equal(byId.get('onsite').remoteScope,'onsite');
 assert.equal(byId.has('closed'),false);assert.equal(byId.has('bad'),false);
 console.log('UX Jobs partner feed relay regression passed.');
}finally{globalThis.fetch=originalFetch;}
