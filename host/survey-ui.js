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
  $("samplesCsv").onclick=()=>download("raw-urad.csv",Survey.template());
  $("feedbackCsv").onclick=()=>download("aligned-urad.csv",Survey.template(true));
  $("checkCsv").onclick=()=>download("check-urad.csv",Survey.checkHeader+"\r\n1,,,,");
  $("saveBin").onclick=()=>download("angle-urad-"+fitted.id.toString(16)+".bin",fitted.bytes,"application/octet-stream");
  $("saveFit").onclick=()=>download("fit.json",JSON.stringify(fitted.report,null,2),"application/json");
  $("saveCheck").onclick=()=>download("residuals-urad.csv",checked.csv);
  $("useFit").onclick=()=>{
    if(!fitted || uploading) return;
    $("gridFile").value="";
    displayGrid(fitted);
    $("gridDetails").textContent="本机制表 · "+$("gridDetails").textContent;
    show("grid");
  };
  const urad=x=>Number(x.toFixed(4))+" µrad";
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
      const {feedback,residualUrad,maxBackUrad,peakUrad}=report;
      state.textContent=(feedback?"闭环重合 · 直接拟合":"原始测量 · 角度反演")+" · 6,561 个节点通过校验";
      metrics("fitMetrics",[["拟合残差 RMS",urad(residualUrad.rms)],["最大拟合残差",urad(residualUrad.max)],
        [feedback?"最大量化偏差":"最大回代偏差",urad(maxBackUrad)],["峰值补偿",urad(peakUrad)],["CRC32",report.crc32.toUpperCase()]]);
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
      state.textContent=count+" 个角度回检点 · 请按实际角度公差评估";
      metrics("checkMetrics",[["最大角度误差",urad(max)],["最大误差点号",worst],["RMS",urad(rms)]]);
      $("saveCheck").hidden=false;
    });
  };
})();
