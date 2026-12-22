// The editor runs in the owner's signed-in workspace. Do not copy form data
// or referral, account or session parameters into JobPilot.
(async () => {
  const [tab] = await chrome.tabs.query({active:true,currentWindow:true});
  if (!tab?.id) return;
  const context = new URLSearchParams();
  if (tab.url) {
    const url = new URL(tab.url);
    const id = url.searchParams.get('jobSeqNo');
    const token = url.searchParams.get('token');
    url.search = url.hash = '';
    if (url.protocol === 'https:' && !url.username && !url.password) {
      if (url.host === 'careers.firstam.com' && url.pathname === '/apply' && /^[\w-]+$/.test(id || '')) {
        url.searchParams.set('jobSeqNo',id);
        context.set('posting',url.href);
      } else if (['job-boards.greenhouse.io','boards.greenhouse.io','my.greenhouse.io'].includes(url.host)) {
        if (url.pathname === '/embed/job_app' && /^\d+$/.test(token || '')) {
          url.searchParams.set('token',token);
          context.set('posting',url.href);
        } else if (/^\/(?:[\w-]+\/)?jobs\/\d+(?:\/apply)?\/?$/.test(url.pathname)) context.set('posting',url.href);
      } else if (['jobs.lever.co','jobs.ashbyhq.com'].includes(url.host) &&
                 /^\/[\w.-]+\/[\w-]+(?:\/apply|\/application)?\/?$/.test(url.pathname)) {
        context.set('posting',url.href);
      }
    }
  }
  if (!context.size) {
    const feed = await chrome.tabs.sendMessage(tab.id,{type:'jobpilot.selected-role'},{frameId:0}).catch(()=>null);
    if (feed?.jobId) context.set('job',feed.jobId);
  }
  const panel = document.createElement('section');
  panel.className = 'block';
  panel.id = 'jobpilot-documents';
  const heading = document.createElement('h2');
  heading.textContent = 'Application documents';
  const actions = document.createElement('div');
  actions.style.cssText = 'display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:8px 0';
  for (const [kind,label] of [['letter','Tailor cover letter'],['cv','Tailored CV · PDF']]) {
    const link = document.createElement('a');
    link.href = 'https://gmphub.github.io/jobpilot/cover-letter?document=' + kind + '#' + context;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = label;
    link.style.cssText = 'display:block;border:1px solid #1c1a17;padding:10px 3px;text-align:center;font-weight:600;text-decoration:none;border-radius:5px;' +
      (kind==='letter' ? 'background:#1c1a17;color:#fff' : 'color:#1c1a17');
    actions.append(link);
  }
  const note = document.createElement('div');
  note.style.cssText = 'color:#6b655c;font-size:12px';
  note.textContent = context.size ? 'Review in JobPilot. Your attached CV stays unchanged.' : 'Choose the role in JobPilot to prepare your documents.';
  panel.append(heading,actions,note);
  const header = document.querySelector('header');
  if (header) header.after(panel);
  else document.body.prepend(panel);
})();
