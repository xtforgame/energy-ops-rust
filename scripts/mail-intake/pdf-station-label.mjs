export {mergeInvoicePdf} from '../ef-automation/invoice-merge.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {PDFDocument,rgb,pushGraphicsState,popGraphicsState,concatTransformationMatrix,drawObject} from 'pdf-lib';
import {PDFiumLibrary} from '@hyzyla/pdfium/inline';
import fontkit from '@pdf-lib/fontkit';

// New derivative only: source bytes never change.
export async function verifyFeePages(bytes,pages){
 const pdf=await PDFDocument.load(bytes);
 if(!Array.isArray(pages)||!pages.length||pages.length!==pdf.getPageCount()||pages.some((p,i)=>p!==i+1))throw Error('unmatched_fee_pages');
}
export async function labelStationPdf(bytes,station,{fontPath}={}){
 if(!station?.trim()||station.length>240)throw Error('invalid_station_label');
 // Variable CJK fonts can extract correct text while painting missing glyphs after subsetting.
 const candidates=fontPath?[fontPath]:['kaiu.ttf'].map(n=>path.join(process.env.SystemRoot||'C:/Windows','Fonts',n));
 let fontBytes;for(const p of candidates){try{fontBytes=await fs.readFile(p);break;}catch(e){if(e.code!=='ENOENT')throw e;}}
 if(!fontBytes)throw Error('chinese_font_missing');
 const engine=await (library??=PDFiumLibrary.init({disableBase64Warning:true}));
 const src=await engine.loadDocument(bytes);
 try{
 if(!src.getPageCount())throw Error('empty_pdf');
 const out=await PDFDocument.create();out.registerFontkit(fontkit);out.setCreationDate(new Date(0));out.setModificationDate(new Date(0));
 const font=await out.embedFont(fontBytes,{subset:true});
 const title=`${station}`;const chars=new Set(font.getCharacterSet());
 if([...title].some(c=>!chars.has(c.codePointAt(0))))throw Error('station_font_missing_glyph');

 // Render before stamping so readers cannot substitute fonts inside the archived bill.
 for(let i=0;i<src.getPageCount();i++){
  const p=src.getPage(i);
  try{
   const {originalWidth:w,originalHeight:h}=p.getOriginalSize();
   if(!(w>=100&&h>=100&&w*h<=2500000))throw Error('unsupported_page_size');
   const bitmap=await p.render({scale:3,render:'bitmap',renderFormFields:true});
   const {width:W,height:H,data}=bitmap;
   const pixels=new Uint8Array(W*H*3);
   for(let a=0,b=0;a<data.length;a+=4){
    pixels[b++]=data[a];pixels[b++]=data[a+1];pixels[b++]=data[a+2];
   }
   const page=out.addPage([w,h]);
   const stream=out.context.flateStream(pixels,{Type:'XObject',Subtype:'Image',Width:W,Height:H,ColorSpace:'DeviceRGB',BitsPerComponent:8});
   const image=page.node.newXObject('Bill',out.context.register(stream));
   page.pushOperators(pushGraphicsState(),concatTransformationMatrix(w,0,0,h,0,0),drawObject(image),popGraphicsState());
   const spot=findSpace(bitmap,font,title);
   if(spot)page.drawText(title,{...spot,font,color:rgb(.09,.22,.55)});
   else if(i===0)throw Error('no_clear_station_area');
  }finally{p.close();}
 }
 out.setTitle(title);out.setProducer('EnergyOps station archive copy');
 return Buffer.from(await out.save());
 }finally{src.destroy();}
}
let library;

// Search in PDF points. Mark ink conservatively, including pale handwriting and rules.
function findSpace({width:W,height:H,data},font,title){
 const w=Math.floor(W/3),h=Math.floor(H/3),stride=w+1;
 const sums=new Uint32Array(stride*(h+1));
 let rule;
 for(let y=0;y<h;y++){
  let row=0;
  for(let x=0;x<w;x++){
   let ink=false;
   for(let j=0;j<3&&!ink;j++)for(let k=0;k<3;k++){
    const pos=((3*y+j)*W+3*x+k)*4;
    if(Math.min(data[pos],data[pos+1],data[pos+2])<222){ink=true;break;}
   }
   row+=Number(ink);
   sums[(y+1)*stride+x+1]=sums[y*stride+x+1]+row;
  }
  if(y<h*.35||y>h*.53)continue;
  let start=Math.floor(w*.39);
  for(let x=start;x<w;x++){
   const a=y*stride+x;
   if(sums[a+stride+1]-sums[a+stride]===sums[a+1]-sums[a]){
    if(x-start>w*.29&&x<w*.97)rule={x:start+4,y:y+6,width:x-start-8};
    start=x+1;
   }
  }
 }
 function clear(x,y,b,t){
  const a=y*stride+x,c=a+t*stride;
  return sums[c+b]-sums[c]===sums[a+b]-sums[a];
 }
 for(const preferred of [true,false]){
  if(preferred&&!rule)continue;
  for(let size=16;size>=9;size--){
   const b=Math.ceil(font.widthOfTextAtSize(title,size))+8,t=Math.ceil(size*1.5)+4;
   if(b>(preferred?rule.width:w-16))continue;
   const x0=preferred?rule.x:Math.min(w-b-10,Math.floor(w*.49));
   const y0=preferred?rule.y:Math.floor(h*.44);
   for(let d=0;d<(preferred?60:h);d+=2){
    for(const y of preferred?[y0+d]:[y0+d,y0-d]){
     if(y<8||y+t>h-8)continue;
     for(let dx=0;dx<(preferred?1:w);dx+=5){
      for(const x of [x0+dx,x0-dx]){
       if(x>=8&&x+b<=w-8&&clear(x,y,b,t))return {x:x+4,y:H/3-y-size-2,size};
      }
     }
    }
   }
  }
 }
}

export {calculationHtml} from '../ef-automation/rent-calculation-document.mjs';
export {readFields} from '../ef-automation/csv-fields.mjs';
export {rentalCsv} from '../ef-automation/rental-csv.generated.mjs';
