// PDF extraction and OCR run in the browser. Only OCR engine/language assets are fetched.
let pdfEngine: Promise<typeof import("pdfjs-dist")> | undefined;
function pdfjs() {
  return pdfEngine ??= Promise.all([import("pdfjs-dist"), import("pdfjs-dist/build/pdf.worker.min.mjs?url")]).then(([lib, worker])=>{
    lib.GlobalWorkerOptions.workerSrc=worker.default; return lib;
  });
}
const MAX_PAGES=8;
const MAX_OCR_PAGES=5;
export async function readInvoiceFile(file:File, progress:(note:string)=>void=()=>{}) {
  if(file.size>20*1024*1024) throw new Error("Choose a file under 20 MB.");
  const pdf=/\.pdf$/i.test(file.name)||file.type==="application/pdf";
  if(!pdf && !/^image\/(png|jpeg|webp)$/.test(file.type) && !/\.(png|jpe?g|webp)$/i.test(file.name)) throw new Error("Use a PDF, PNG, JPG, or WebP invoice.");
  let worker: Awaited<ReturnType<typeof import("tesseract.js").createWorker>> | undefined;
  const recognize=async (image: File | HTMLCanvasElement) => {
    if(!worker) {
      progress("Loading local OCR…");
      const ocr=await import("tesseract.js");
      worker=await ocr.createWorker("eng",1,{
        workerPath:"https://cdn.jsdelivr.net/npm/tesseract.js@6.0.1/dist/worker.min.js",
        corePath:"https://cdn.jsdelivr.net/npm/tesseract.js-core@6.0.0",
        langPath:"https://cdn.jsdelivr.net/npm/@tesseract.js-data/eng@1.0.0/4.0.0_best_int",
        cacheMethod:"none", // OCR output never leaves this browser.
      });
    }
    return (await worker.recognize(image)).data.text;
  };
  try{
    if(!pdf) {
      const bitmap=await createImageBitmap(file);
      try {
        const scale=Math.min(1,2400/Math.max(bitmap.width,bitmap.height));
        const canvas=document.createElement("canvas");
        canvas.width=Math.round(bitmap.width*scale);canvas.height=Math.round(bitmap.height*scale);
        canvas.getContext("2d")!.drawImage(bitmap,0,0,canvas.width,canvas.height);
        return (await recognize(canvas)).slice(0,60000);
      }finally{bitmap.close();}
    }
    const lib=await pdfjs();
    const doc=await lib.getDocument({data:await file.arrayBuffer(),isEvalSupported:false,enableXfa:false,disableFontFace:true}).promise;
    try{
      if(doc.numPages>MAX_PAGES) throw new Error("Upload one invoice of up to eight PDF pages.");
      const result:string[]=[];
      let scans=0;
      for(let i=1;i<=doc.numPages;i++){
        progress(`Reading page ${i} of ${doc.numPages}…`);
        const page=await doc.getPage(i);
        const items=await page.getTextContent();
        const rows:{y:number; cells:{x:number;width:number;str:string}[]}[]=[];
        for(const item of items.items){
          if(!("str" in item)||!item.str.trim())continue;
          const [, , , , x,y]=item.transform;
          let row=rows.find(r=>Math.abs(r.y-y)<=2.5);
          if(!row){row={y,cells:[]};rows.push(row);}
          row.cells.push({x,width:item.width,str:item.str});
        }
        let data=rows.sort((a,b)=>b.y-a.y).map(r=>r.cells.sort((a,b)=>a.x-b.x).map(c=>c.str).join(" ")).join("\n");
        if(data.replace(/\W/g,"").length<45){
          if(++scans>MAX_OCR_PAGES) throw new Error("OCR supports up to five scanned pages per invoice.");
          const first=page.getViewport({scale:1});
          const viewport=page.getViewport({scale:Math.min(2.4,2350/Math.max(first.width,first.height))});
          const canvas=document.createElement("canvas");
          canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
          await page.render({canvasContext:canvas.getContext("2d")!,viewport}).promise;
          data=await recognize(canvas);
          canvas.width=canvas.height=0;
        }
        result.push(data);
      }
      return result.join("\n").slice(0,60000);
    }finally{await doc.destroy();}
  }finally{await worker?.terminate();}
}
