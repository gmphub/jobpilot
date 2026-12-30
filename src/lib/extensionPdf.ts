import { jsPDF } from 'jspdf';
import { latoText, registerLato } from './lato';
import type { CvCopy } from './extensionCv';

export function renderCv(copy:CvCopy){
  const pdf=new jsPDF({unit:'pt',format:'a4',compress:true,putOnlyUsedFonts:true});
  registerLato(pdf);
  pdf.setProperties({title:copy.filename.replace(/_/g,' ').replace(/\.pdf$/i,''),author:copy.rows[0][1]});
  let y=48;
  const left=45,width=505;
  for(const [i,[kind,raw]] of copy.rows.entries()){
    const text=latoText(raw).replace(/\s+/g,' ').trim();
    const section=kind==='heading',role=kind==='role',bullet=kind==='bullet';
    const size=kind==='name'?22:section?12:role?10.2:kind==='contact'?9.5:10.5;
    pdf.setFont('Lato',section||role||kind==='name'?'bold':'normal');
    pdf.setFontSize(size);
    const lines=pdf.splitTextToSize(text,width-(bullet?14:0)) as string[];
    const step=size*1.27, space=section?12:role?7:3;
    if(y+space+lines.length*step+(section?58:role?32:0)>798 && i>0){
      pdf.addPage();y=48;
    }
    y+=space;
    if(section){
      pdf.setDrawColor(157,188,183);
      pdf.line(left,y-8,left+width,y-8);
    }
    if(section||kind==='name')pdf.setTextColor(14,79,73);
    else pdf.setTextColor(27,42,50);
    if(bullet)pdf.text('-',left+2,y+size);
    for(const line of lines){
      if(y+step>798){pdf.addPage();y=48;}
      pdf.text(line,left+(bullet?14:0),y+size);y+=step;
    }
  }
  return pdf.output('datauristring').split(',')[1];
}
