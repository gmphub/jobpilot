const home='https://gmphub.github.io/jobpilot/';
const history=home+'automation/history.json';
const script=home+'isolated-desk.js';
export async function openDesk(browser,session,deskSource,feed){
  const desk=await browser.newContext({serviceWorkers:'block',acceptDownloads:false});
  const options={headers:{'cache-control':'no-store','content-security-policy':"default-src 'none'; script-src 'self'; connect-src 'self' https://identitytoolkit.googleapis.com https://firestore.googleapis.com https://securetoken.googleapis.com https://www.googleapis.com; frame-src 'none'; base-uri 'none'"}};
  await desk.route('**/*',route=>{
    const u=route.request().url();
    if(u===home)return route.fulfill({...options,contentType:'text/html; charset=utf-8',body:'<!doctype html><meta charset=utf-8><title>JobPilot</title><script src="isolated-desk.js"></script>'});
    if(u===script)return route.fulfill({contentType:'application/javascript; charset=utf-8',body:deskSource});
    if(u===history && feed)return route.fulfill({contentType:'application/json',body:feed});
    if(/^https:\/\/(?:identitytoolkit|firestore|securetoken|www)\.googleapis\.com\//.test(u))return route.continue();
    return route.abort();
  });
  const page=await desk.newPage();
  await page.goto(home,{waitUntil:'domcontentloaded',timeout:15000});
  const initial=await page.evaluate(s=>window.cloudDesk.start(s),session);
  return {page,initial,health:()=>page.evaluate(()=>window.cloudDesk.health()),close:()=>desk.close()};
}
