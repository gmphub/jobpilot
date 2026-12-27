import type { CVAsset, Profile } from '../types';

export type CvProfile = Profile & { attachTailoredCv?:boolean; masters?: Pick<CVAsset,'id'|'category'|'fileName'|'extractedText'>[] };
export type Posting = { selectedCvId?:string; title?: string; description: string; company?: string };
export type CvRow = [kind:'name'|'title'|'contact'|'heading'|'role'|'body'|'bullet', text:string];
export type CvCopy = { source:string; filename:string; rows:CvRow[] };
const clean=(s='')=>s.replace(/<PARSED TEXT FOR PAGE:[^>]*>/gi,' ').replace(/\s+/g,' ').trim();
const fold=(s='')=>clean(s).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
export function sources(profile:CvProfile){
  const email=fold(profile.email), name=fold(profile.name);
  return (profile.masters||[]).filter(cv=>{
    const text=fold(cv.extractedText);
    return email && name && text.slice(0,800).includes(email) && text.slice(0,220).includes(name) &&
      text.includes('professional experience') && text.includes('education');
  });
}

// Job text only changes ordering. Never copy a vacancy's requirements into applicant facts.
export function tailor(profile:CvProfile, posting:Posting):CvCopy {
  if(/metadata.only listing|linkedin job alert match|alert email carries no job description/i.test(posting.description)||clean(posting.description).length<60)throw Error('A longer job description is needed.');
  const title=fold(posting.title), body=fold(posting.description);
  const target=/teacher|language trainer|english instructor|italian instructor|tutor/.test(title)?'teacher':
    /instructional|curriculum|elearning|e-learning/.test(title)?'instructional-design':
    /learning experience|product design|ux|ui design|lxd/.test(title)?'lxd':
    /language teaching|teach english|teach italian/.test(body)?'teacher':/instructional design|curriculum/.test(body)?'instructional-design':'lxd';
  const tokens=(s:string)=>new Set(fold(s).match(/[a-z0-9]{4,}/g)||[]);
  const keywords=tokens(body), priority=tokens(title);
  const score=(s:string)=>[...tokens(s)].reduce((n,w)=>n+(/^(with|that|from|into|their|your|will|they|this|have|through|using|work|team|what|other|about|including|more)$/.test(w)?0:priority.has(w)?4:keywords.has(w)?1:0),0);
  const rank=(a:string,b:string)=>score(b)-score(a);
  if(profile.attachTailoredCv===false)throw Error('Tailoring is off. Attach your original CV using the employer file chooser.');
  const available=sources(profile).filter(cv=>!posting.selectedCvId||cv.id===posting.selectedCvId);
  if(posting.selectedCvId&&!available.length)throw Error('Selected CV unavailable. Attach the approved original manually.');
  const choices=available.map(cv=>{
    const text=clean((cv.extractedText||'').replace(/^[ \t]*(contact|professional profile|professional experience|education|core skills|digital tools|languages|certification|areas of interest)[ \t]*:?[ \t]*$/gim,(_,h:string)=>h.toUpperCase()));
    const heading=text.split(/\bCONTACT\b/i)[0].slice(clean(profile.name).length).trim();
    const category=/instructional design/i.test(heading.split(/[·|]/)[0])?'instructional-design':/teacher/i.test(heading)?'teacher':/learning experience/i.test(heading)?'lxd':cv.category;
    return {cv,text,heading,weight:(category===target?1000:0)+score(text)};
  }).sort((a,b)=>b.weight-a.weight);
  if(!choices.length)throw Error('No matching master with readable CV text in JobPilot.');
  const {cv,text,heading}=choices[0];
  const section=(start:string,end:string)=>clean(text.split(start)[1]?.split(end)[0]);
  const summary=section('PROFESSIONAL PROFILE','PROFESSIONAL EXPERIENCE');
  const experience=section('PROFESSIONAL EXPERIENCE','EDUCATION');
  const education=clean(text.split('CORE SKILLS')[0].split('EDUCATION').at(-1));
  // Reintroduce item boundaries lost by single-line PDF extraction. Keep the original words.
  const skills=section('CORE SKILLS','DIGITAL TOOLS')
    .split(/ (?=Learning Experience Design|Assessment Design|Educational Content Development|Learning Material Design|Digital Learning|Learning Technologies|Information Architecture|Learner-Centred Design|AI-Assisted Learning Workflows|Learner Journey and Onboarding|Information Design and Architecture|Curriculum and Content Structuring|Usability and Accessibility|User-Centred Approach|Multilingual Communication|Teaching Material Development|Information Structuring and Simplification|Individual and Group Instruction|Online Teaching|Corporate Language Training|Academic Teaching|Personalised Learning|Intercultural Communication|Pronunciation and Practical Communication|Information Organisation and Simplification)/)
    .sort(rank).join('  ·  ');
  const tools=section('DIGITAL TOOLS','LANGUAGES').split(/ (?=Adobe |Figma|Storyline|AI tools )/).sort(rank).join(' · ');
  const languages=section('LANGUAGES','CERTIFICATION').replace(/ (?!Native|Fluent)(?=[A-Z][a-z]+ [—–-] )/g,' · ');
  const certificate=section('CERTIFICATION','AREAS OF INTEREST');
  if(!summary || !experience || !education || !heading || heading.length>190)throw Error('Check the master CV section headings in JobPilot.');
  const rows:CvRow[]=[['name',profile.name],['title',heading],
    ['contact',[profile.email,profile.phone,profile.location].filter(Boolean).join('   |   ')]];
  const websites=(profile.portfolio||'').split('·').map(s=>s.trim()).filter(Boolean);
  for(const link of websites.slice(0,2))rows.push(['contact',link]);
  const summaryLines=summary.split(/(?<=[.!?])\s+(?=[A-Z])/);
  const best=summaryLines.slice(1).sort(rank).slice(0,2);
  rows.push(['heading','Professional profile'],['body',summaryLines.filter((s,i)=>!i||best.includes(s)).join(' ')]);
  const groups:{role:string;facts:string[]}[]=[];
  // PDF extraction may flatten all line breaks. Split only at a role followed by its dates.
  const chunks=experience.split(/\s*[•●▪]\s*/);
  let group={role:chunks.shift()||'',facts:[] as string[]};
  groups.push(group);
  for(const chunk of chunks){
    const boundary=chunk.match(/^(.*?[.!?])\s+([A-Z][A-Z ,&/.'’–—-]{5,}\s+(?:19\d\d|20\d\d|PRESENT)\b.*)$/);
    const fact=clean(boundary?.[1]||chunk).replace(/ Selected projects on (?:Behance|(?:https?:\/\/)?professorparticular\.info\/LXD\/index\.html)\.?$/i,'');
    if(fact)group.facts.push(fact);
    if(boundary){group={role:clean(boundary[2]),facts:[]};groups.push(group);}
  }
  if(groups.length<1 || !/\b(?:19|20)\d\d\b/.test(groups[0].role) || groups.some(g=>!g.facts.length||g.role.length>200||g.facts.some(f=>f.length>550)))throw Error('Could not verify the roles and dates in the selected master.');
  rows.push(['heading','Professional experience']);
  const relevance=(g:typeof group)=>score(g.role+' '+g.facts.join(' '))+2*score(g.role)+
    (/product design|ux|ui design/.test(title)&&/ux|graphic|information design/i.test(g.role)?12:0);
  for(const g of groups.sort((a,b)=>relevance(b)-relevance(a))){
    rows.push(['role',g.role]);
    for(const fact of g.facts.sort(rank).slice(0,3))rows.push(['bullet',fact]);
  }
  rows.push(['heading','Education'],['body',education]);
  for(const [label,value] of [['Core skills',skills],['Digital tools',tools],['Languages',languages],['Certification',certificate]]){
    if(value)rows.push(['heading',label],['body',value]);
  }
  const filename=profile.name.replace(/[^\p{L}\d]+/gu,'_')+'_'+cv.category+'_CV.pdf';
  return {source:cv.fileName||cv.category,filename,rows};
}
