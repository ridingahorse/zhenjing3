"use strict";
(()=>{
  const el=name=>document.getElementById("film"+name);
  const canvas=el("Canvas"),ctx=canvas.getContext("2d",{willReadFrequently:true});
  let source,roi,grid,origin,drag;
  const full=()=>({x:0,y:0,w:canvas.width,h:canvas.height});
  const box=(a,b)=>({x:Math.min(a.x,b.x),y:Math.min(a.y,b.y),w:Math.abs(a.x-b.x),h:Math.abs(a.y-b.y)});
  function status(text,error=false) {
    el("Status").textContent=text;
    el("Status").classList.toggle("error",error);
  }
  function clearResult() {
    grid=origin=drag=null;
    el("Export").disabled=true;
    el("Metrics").replaceChildren();
    el("Cursor").textContent="移动鼠标查看交点";
  }
  function draw(selection) {
    if(!source) return;
    ctx.drawImage(source,0,0);
    const {x,y,w,h}=roi;
    ctx.save();
    ctx.translate(x+.5,y+.5);
    if(grid && el("Overlay").checked) {
      const cols=grid.x.lines,rows=grid.y.lines;
      ctx.beginPath();
      ctx.rect(-.5,-.5,w,h);
      ctx.clip();
      for(const vertical of [true,false]) {
        ctx.beginPath();
        for(const l of vertical?cols:rows) {
          const bounds=vertical?rows:cols;
          for(const end of [0,1]) {
            const edge=end?bounds.at(-1):bounds[0];
            const t=(edge.b+edge.m*l.b)/(1-edge.m*l.m),v=l.b+l.m*t;
            const u=vertical?v:t,j=vertical?t:v;
            if(end) ctx.lineTo(u,j); else ctx.moveTo(u,j);
          }
        }
        ctx.strokeStyle=vertical?"#43f5ccbc":"#ffd165bd";
        ctx.lineWidth=1;
        ctx.stroke();
      }
    }
    ctx.restore();
    const r=selection||roi;
    ctx.lineWidth=2;
    ctx.strokeStyle="#ffe19c";
    if(selection || r.w!==canvas.width || r.h!==canvas.height) ctx.strokeRect(r.x,r.y,r.w,r.h);
    if(origin) {
      ctx.beginPath();
      ctx.arc(x+origin.u+.5,y+origin.v+.5,Math.max(6,canvas.width/160),0,2*Math.PI);
      ctx.strokeStyle="#ff4765";
      ctx.lineWidth=Math.max(2,canvas.width/500);
      ctx.stroke();
    }
  }
  function detect() {
    clearResult();
    const {x,y,w,h}=roi;
    ctx.drawImage(source,0,0);
    try {
      const hint=el("Pitch").value;
      grid=FilmGrid.detect(ctx.getImageData(x,y,w,h),hint?Number(hint):0);
      const {x:cols,y:rows,points}=grid;
      for(const [key,value] of [
        ["纵线 / 横线",cols.lines.length+" / "+rows.lines.length],
        ["X / Y 间距",cols.step.toFixed(2)+" / "+rows.step.toFixed(2)+" px"],
        ["拟合交点",points.length],["疑似缺列 / 缺行",cols.missing+" / "+rows.missing]
      ]) {
        const dt=document.createElement("dt"),dd=document.createElement("dd");
        dt.textContent=key; dd.textContent=value;
        el("Metrics").append(dt,dd);
      }
      status((cols.missing+rows.missing?"存在缺线，编号按间距估计。":"")+"请核对叠线并单击交点设原点");
      el("Overlay").checked=true;
    } catch(e) { status(e.message,true); }
    draw();
  }
  async function load(getBlob) {
    for(const id of ["File","Capture","Run","Reset","Zoom","Export"]) el(id).disabled=true;
    clearResult();
    source?.close();
    source=null;
    canvas.hidden=true;
    el("Empty").hidden=false;
    el("Size").textContent="等待图像";
    status("正在读取原图…");
    try {
      const image=await createImageBitmap(await getBlob());
      if(image.width*image.height>20000000) {image.close();throw Error("图像超过 2000 万像素，请先裁剪");}
      source=image;
      canvas.width=image.width;canvas.height=image.height;
      canvas.hidden=false;
      el("Empty").hidden=true;
      el("Size").textContent=image.width+" × "+image.height+" px";
      roi=full();
      detect();
    } catch(e) {status(e.message,true);}
    finally {
      el("File").disabled=false;
      el("Capture").disabled=!local;
      for(const id of ["Run","Reset","Zoom"]) el(id).disabled=!source;
    }
  }
  const local=location.hostname==="127.0.0.1" && location.protocol==="http:";
  el("Capture").disabled=!local;
  el("Camera").textContent=local?"先关闭 MVS 客户端中的相机连接。":"海康 GigE 抓拍需运行 python host/vision_camera.py 并打开 http://127.0.0.1:8765";
  el("Capture").onclick=()=>load(async()=>{
    const resp=await fetch("/capture",{method:"POST",headers:{"X-Vision":"single"}});
    if(!resp.ok) throw Error(resp.status===503?await resp.text():"请使用 vision_camera.py 启动本机服务");
    return resp.blob();
  });
  el("File").onchange=e=>{
    const file=e.target.files[0];
    if(file) load(()=>file);
    e.target.value="";
  };
  el("Pitch").oninput=()=>{
    if(source) {clearResult();draw();status("间距已更改，请重新识别");}
  };
  el("Zoom").onclick=()=>{
    const native=canvas.classList.toggle("native");
    el("Zoom").textContent=native?"适应窗口":"原始大小";
  };
  el("Overlay").onchange=()=>draw();
  el("Run").onclick=detect;
  el("Reset").onclick=()=>{roi=full();detect();};
  function pixel(e) {
    const rect=canvas.getBoundingClientRect();
    return {x:Math.max(0,Math.min(canvas.width,Math.round((e.clientX-rect.left)*canvas.width/rect.width))),
            y:Math.max(0,Math.min(canvas.height,Math.round((e.clientY-rect.top)*canvas.height/rect.height)))};
  }
  function nearest({x,y}) {
    if(!grid) return;
    let d=(Math.min(grid.x.step,grid.y.step)*.72)**2,hit;
    for(const p of grid.points) {
      const r=(p.u+roi.x-x)**2+(p.v+roi.y-y)**2;
      if(r<d) {d=r;hit=p;}
    }
    if(hit) el("Cursor").textContent="("+ (hit.u+roi.x).toFixed(2)+", "+(hit.v+roi.y).toFixed(2)+") px"+
      (origin?" · ("+(hit.i-origin.i)*5+", "+(origin.j-hit.j)*5+") mm":"");
    return hit;
  }
  canvas.onpointerdown=e=>{
    if(e.button!==0) return;
    canvas.setPointerCapture(e.pointerId);
    drag=pixel(e);
  };
  canvas.onpointermove=e=>{
    if(drag) draw(box(drag,pixel(e)));
    else nearest(pixel(e));
  };
  canvas.onpointercancel=()=>{drag=null;draw();};
  canvas.onpointerup=e=>{
    if(!drag) return;
    const pos=pixel(e),r=box(drag,pos);
    drag=null;
    if(r.w>=100 && r.h>=100) {roi=r;detect();return;}
    if(Math.max(r.w,r.h)<8 && grid) {
      const hit=nearest(pos);
      if(hit) {
        origin=hit;
        nearest(pos);
        el("Export").disabled=false;
        status("原点已选 · 红圈标记，右 +X，上 +Y");
      }
    } else status("选区宽高均需至少 100 px",true);
    draw();
  };
  el("Export").onclick=()=>{
    const a=document.createElement("a");
    a.href=URL.createObjectURL(new Blob([FilmGrid.csv(grid.points,origin,roi.x,roi.y)],{type:"text/csv"}));
    a.download="film-5mm.csv";
    a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),1000);
  };
})();
