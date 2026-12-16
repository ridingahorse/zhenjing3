"use strict";
(()=>{
  let fitted,checked;
  function download(name,data,type="text/csv") {
    const link=document.createElement("a");
    link.href=URL.createObjectURL(new Blob([data],{type}));
    link.download=name;
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),1000);
  }
  $("samplesCsv").onclick=()=>download("samples-1000mm.csv",Survey.template());
  $("checkCsv").onclick=()=>download("check.csv",Survey.checkHeader+"\r\n1,,,,");
  $("saveBin").onclick=()=>download("angle-urad-"+fitted.id.toString(16)+".bin",fitted.bytes,"application/octet-stream");
  $("saveFit").onclick=()=>download("fit.json",JSON.stringify(fitted.report,null,2),"application/json");
  $("saveCheck").onclick=()=>download("residuals.csv",checked.csv);
  $("useFit").onclick=()=>{
    if(!fitted || uploading) return;
    $("gridFile").value="";
    displayGrid(fitted);
    $("gridDetails").textContent="本机制表 · "+$("gridDetails").textContent;
    show("grid");
  };
  const mm=x=>Number(x.toFixed(6))+" mm";
  async function load(input,state,render) {
    const file=input.files[0];
    state.className="packet";
    state.textContent="等待导入";
    if(!file) return;
    try {
      if(file.size>1024*1024) throw Error("文件超过 1 MB");
      const csv=await file.text();
      if(input.files[0]===file) render(csv,state);
    } catch(e) {
      state.className="packet error";
      state.textContent=e.message;
    }
  }
  $("sampleFile").onchange=e=>{
    fitted=null;
    $("fitResults").hidden=true;
    load(e.target,$("fitState"),(csv,state)=>{
      const {bytes,report}=Survey.generate(csv);
      fitted={...Grid.parse(bytes),report};
      report.crc32=fitted.id.toString(16).padStart(8,"0");
      const {residualMm,maxBackMm,peakUrad}=report;
      state.textContent="49 点拟合 · 6,561 个节点通过回代校验";
      if(residualMm.max>0.1) {
        state.className="packet error";
        state.textContent+="。拟合残差偏大，请检查靶面、点号和测量条件。";
      }
      metrics("fitMetrics",[["拟合残差 RMS",mm(residualMm.rms)],["最大拟合残差",mm(residualMm.max)],
        ["最大回代偏差",mm(maxBackMm)],["峰值补偿",peakUrad.toFixed(2)+" µrad"],["CRC32",report.crc32.toUpperCase()]]);
      $("fitResults").hidden=false;
    });
  };
  $("checkFile").onchange=e=>{
    checked=null;
    $("saveCheck").hidden=true;
    $("checkMetrics").replaceChildren();
    load(e.target,$("checkState"),(csv,state)=>{
      checked=Survey.inspect(csv);
      const {count,max,rms,worst}=checked;
      const ok=max<=0.1+1e-12;
      state.textContent=count+" 个回检点 · "+(ok?"所测各点均在 0.1 mm 内":"存在超过 0.1 mm 的点");
      if(!ok) state.className="packet error";
      metrics("checkMetrics",[["最大误差",mm(max)],["最大误差点号",worst],["RMS",mm(rms)]]);
      $("saveCheck").hidden=false;
    });
  };
})();
