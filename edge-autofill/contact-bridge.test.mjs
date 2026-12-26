import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const script=name=>readFile(new URL('./contact/'+name,import.meta.url),'utf8');
const browser=await chromium.launch();
try {
  const desk=await browser.newPage();
  const employer=await browser.newPage();
  const popup=await browser.newPage();
  for(const page of [desk,employer]) await page.route('**/*',r=>r.fulfill({contentType:'text/html',body:'<main></main>'}));
  await desk.goto('https://gmphub.github.io/jobpilot/apply/role1');
  await employer.goto('https://agency.test/vacancies/123/apply');
  await employer.setContent('<form><label>Full name<input></label><label>Telefone<input type="tel"></label><input type="checkbox" required></form>');
  await desk.evaluate(()=>{
    document.body.innerHTML='<section data-contact-desk="role1" data-contact-target="https://agency.test/vacancies/123/apply" data-role-label="Agency · Learning Designer"></section>';
    window.chrome={runtime:{id:'test',getURL:file=>'chrome-extension://test/'+file,onMessage:{addListener:fn=>window.receive=fn}}};
    window.addEventListener('jobpilot:contact-request',e=>{
      if(e.detail==='role1')window.dispatchEvent(new CustomEvent('jobpilot:contact-response',{detail:JSON.stringify({name:'Alba Rossi',phone:'+39 321 1234567'})}));
    });
    window.addEventListener('jobpilot:field-report',e=>{window.report=JSON.parse(e.detail);e.preventDefault();});
  });
  await desk.addScriptTag({content:await script('desk.js')});
  await employer.addScriptTag({content:await script('fields.js')});
  await popup.exposeFunction('relay',msg=>desk.evaluate(m=>{
    let result=null;
    window.receive(m,{id:'test',url:'chrome-extension://test/popup.html'},r=>result=r);
    return result;
  },msg));
  await popup.exposeFunction('scan',args=>employer.evaluate(a=>jobPilotContactScan(...a),args));
  await popup.evaluate(url=>{
    window.chrome={tabs:{query:async q=>q.active?[{id:7,url}]:[{id:7},{id:9}],
      sendMessage:async(id,msg)=>{if(id!==9)throw Error();return window.relay(msg);}},
      scripting:{executeScript:async({args,target})=>{
        if(target.tabId!==7 || (args[0] && target.documentIds[0]!=='doc'))throw Error();
        return [{documentId:'doc',result:await window.scan(args)}];
      }}};
  },employer.url());
  await popup.addScriptTag({content:await script('fields.js')});
  await popup.addScriptTag({content:await script('popup.js')});
  await popup.getByRole('button',{name:'Fill contacts'}).click({timeout:5000});
  await popup.getByText(/Report received by JobPilot/).waitFor({timeout:5000});
  assert.equal(await employer.locator('input').first().inputValue(),'Alba Rossi');
  assert.equal(await employer.locator('input[type=tel]').inputValue(),'+39 321 1234567');
  assert.equal(await employer.locator('input[type=checkbox]').isChecked(),false);
  assert.deepEqual(await desk.evaluate(()=>window.report),{type:'jp.report',role:'role1',host:'agency.test',required:1,
    fields:[{key:'name',state:'filled'},{key:'phone',state:'filled'}]});
  assert.equal(await popup.evaluate(()=>window.relay({type:'jp.contacts',role:'wrong'})),null);
  await employer.evaluate(()=>document.body.innerHTML='<form><label>Username<input autocomplete=username></label><input type=password></form>');
  await popup.evaluate(()=>document.body.replaceChildren());
  await popup.addScriptTag({content:await script('popup.js')});
  await popup.getByPlaceholder('Use profile email').fill('custom-user',{timeout:5000});
  await popup.getByRole('button',{name:'Fill contacts'}).click({timeout:5000});
  await popup.getByText(/Report received by JobPilot/).waitFor({timeout:5000});
  assert.equal(await employer.locator('input').first().inputValue(),'custom-user');
  assert.deepEqual(await desk.evaluate(()=>window.report),{type:'jp.report',role:'role1',host:'agency.test',required:0,
    fields:[{key:'username',state:'filled'}]});
  // Launch from Apply and the feed without requesting contacts or opening an arbitrary page.
  await popup.exposeFunction('inspectTab',({source,args})=>desk.evaluate(({source,args})=>{
    const inspect=Function('return ('+source+')')();
    return inspect(...args);
  },{source,args}));
  const launch=async()=>{
    await popup.evaluate(url=>{
      document.body.replaceChildren();
      window.opened=[];
      chrome.tabs.query=async()=>[{id:9,url,windowId:1}];
      chrome.tabs.create=async options=>window.opened.push(options);
      chrome.scripting.executeScript=async({func,args})=>[{result:await window.inspectTab({source:String(func),args})}];
    },desk.url());
    await popup.addScriptTag({content:await script('popup.js')});
  };
  await desk.evaluate(()=>delete document.querySelector("[data-contact-desk]").dataset.contactTarget);
  await desk.evaluate(()=>document.body.insertAdjacentHTML('beforeend','<section data-contact-target="https://agency.test/apply"></section>'));
  await launch();
  await popup.getByRole('button',{name:'Open agency.test'}).click({timeout:5000});
  assert.deepEqual(await popup.evaluate(()=>window.opened),[{url:'https://agency.test/apply',active:true,windowId:1}]);
  await desk.evaluate(()=>document.querySelector('[data-contact-target]').dataset.contactTarget='javascript:alert(1)');
  await launch();
  await popup.getByText(/No direct HTTPS link/).waitFor({timeout:5000});
  assert.equal(await popup.locator('button').count(),0);
  await desk.goto('https://gmphub.github.io/jobpilot/feed');
  await desk.setContent('<article class="job-row"><h3><span>01.</span>Learning Designer</h3><span class="company">Agency</span><a href="https://agency.test/post">Apply ↗</a><button onclick="window.prepared=true">Prepare application</button></article>');
  await desk.evaluate(()=>{
    const row=document.querySelector('article');
    for(let i=0;i<500;i++){
      const copy=row.cloneNode(true);
      copy.querySelector('h3').textContent='Designer '+i;
      copy.querySelector('a').href='https://agency.test/post/'+i;
      if(i===411)copy.classList.add('is-active');
      document.body.append(copy);
    }
  });
  await launch();
  await popup.getByPlaceholder('Search role or company').waitFor({timeout:5000});
  assert.equal(await popup.locator('select').count(),0);
  assert.equal(await popup.getByRole('button',{name:/Designer 411/}).count(),1);
  await popup.getByPlaceholder('Search role or company').fill('Learning');
  await popup.getByRole('button',{name:/Prepare and open ·/}).click({timeout:5000});
  await popup.waitForFunction(()=>window.opened.length===1,null,{timeout:5000});
  assert.equal(await desk.evaluate(()=>window.prepared),true);
  assert.equal(await popup.evaluate(()=>window.opened[0].url),'https://agency.test/post');
  console.log('Popup, isolated form and Apply bridge passed with simulated browser messaging.');
} finally { await browser.close(); }


await import('./contact-installed.test.mjs');
