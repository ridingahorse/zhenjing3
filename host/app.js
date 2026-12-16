"use strict";
const $ = id => document.getElementById(id);
const defaults = {cx:0, cy:0, grid:false, ready:false, thetaMax:PARAM_DEFAULTS.thetaMax, ids:Object.keys(commands).map(Number)};
let device = defaults, page, selected = 0, port, reader, pending, synced = false;
let view, connecting = false;
let gridFile=null, uploading=false, pauseGrid=false;
let paramValues=null, writingParams=false;
let autoStream=null, autoCamToken=0, autoRunning=false, autoStopFlag=false;
let autoMap=null, autoResult=null, autoCurrentPx=null;
let autoLastDetect=0, autoLastCentroid=null, autoOffscreen=null;
let pathMode=false, run=null, vertices=[], planned=[], lastAck=0, painted=0;
const inPath = () => page==="move" && pathMode;
const circleMode = () => $("shape").value==="circle";
let pickingRadius=false;
const coords = () => ["x","y","z"].map(k => $(k).valueAsNumber);
const pointId = () => device.ids.includes(241) ? 241 : 240;
const current = () => page === "move" ? pointId() : selected;
const descriptor = id => commands[id] || {name:"扩展命令",kind:"hex",hint:"请根据固件定义填写十六进制载荷。"};
const isPoint = id => descriptor(id).kind === "point";

function log(message, cls="") {
  const row = document.createElement("div"), time = document.createElement("time");
  time.textContent = new Date().toLocaleTimeString("zh-CN",{hour12:false});
  row.className = cls;
  row.append(time, message);
  $("log").prepend(row);
  if ($("log").children.length > 300) $("log").lastChild.remove();
}
$("clear").onclick = () => $("log").replaceChildren();

function draw() {
  if (page !== "move") return;
  const canvas = $("plane"), w = canvas.clientWidth, h = canvas.clientHeight;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  const c = canvas.getContext("2d");
  c.scale(dpr,dpr);
  const [x,y,z] = coords(), half = fieldLimit(device)*z;
  view = null;
  $("range").textContent = "";
  if (!(half>0) || z>6553.5 || !w || !h) return;
  const r = Math.min(w-92,h-52)/2, ox = w/2, oy = h/2;
  view = {r,ox,oy,half};
  $("range").textContent = "半幅 " + half.toFixed(2) + " mm";
  c.fillStyle = "#f4faf9";
  c.fillRect(ox-r,oy-r,2*r,2*r);
  function line(x1,y1,x2,y2,color) {
    c.strokeStyle=color;
    c.beginPath(); c.moveTo(x1,y1); c.lineTo(x2,y2); c.stroke();
  }
  c.textAlign="center"; c.textBaseline="middle"; c.font="11px Consolas,monospace";
  for(let i=-8;i<=8;i++){
    const d = i*r/8, color = !i ? "#749394" : i%2 ? "#e1eceb" : "#c7dcda";
    line(ox+d,oy-r,ox+d,oy+r,color);
    line(ox-r,oy-d,ox+r,oy-d,color);
    if(i%4===0) {
      c.fillStyle="#536e7a";
      c.fillText(+(device.cx+i*half/8).toFixed(2),ox+d,oy+r+15);
      c.fillText(+(device.cy+i*half/8).toFixed(2),ox-r-24,oy-d);
    }
  }
  c.fillText("+X",ox+r+16,oy); c.fillText("+Y",ox,oy-r-13);
  if (inPath()) {
    const xy = ([a,b]) => [ox+(a-device.cx)*r/half,oy-(b-device.cy)*r/half];
    const path=planned.length ? planned : vertices;
    if(!path.length) return;
    c.save();
    c.beginPath(); c.rect(ox-r-6,oy-r-6,2*r+12,2*r+12); c.clip();
    const stroke = (n,color) => {
      c.beginPath(); c.moveTo(...xy(path[0]));
      for(let i=1;i<n;i++) c.lineTo(...xy(path[i]));
      c.strokeStyle=color; c.lineWidth=2; c.stroke();
    };
    stroke(path.length,planned.length?"#4473b6":"#b93f30");
    if(lastAck) stroke(lastAck,"#008473");
    function dot(point,color,size) {
      c.beginPath(); c.arc(...xy(point),size,0,Math.PI*2); c.fillStyle=color;c.fill();
    }
    if (planned.length<=300) for(const p of planned) dot(p,"#4473b6",1.8);
    if (vertices.length<=150) for(const p of vertices) dot(p,"#173d58",3);
    if(circleMode()) {
      const center=[$("cx").valueAsNumber,$("cy").valueAsNumber];
      const [a,b]=xy(center);
      line(a-5,b,a+5,b,"#4473b6"); line(a,b-5,a,b+5,"#4473b6");
      const [right,mid]=xy(path[0]);
      if(right-a>18) {
        const d=$("direction").value==="cw"?1:-1;
        const top=mid-(right-a);
        line(a-5*d,top-4,a+3*d,top,"#173d58");
        line(a-5*d,top+4,a+3*d,top,"#173d58");
      }
    }
    dot(path[0],"#d87a1d",5);
    if(lastAck) dot(path[lastAck-1],"#008473",6);
    c.restore();
    return;
  }
  const px=ox+(x-device.cx)*r/half, py=oy-(y-device.cy)*r/half;
  if(!(Math.abs(px-ox)<=r+.01 && Math.abs(py-oy)<=r+.01)) return;
  c.setLineDash([4,4]);
  line(ox,py,px,py,"#008473");line(px,oy,px,py,"#008473");
  c.setLineDash([]); c.fillStyle="#008473";
  c.beginPath();c.arc(px,py,6,0,Math.PI*2);c.fill();
  c.beginPath();c.arc(px,py,10,0,Math.PI*2);c.stroke();
}
$("plane").onclick = e => {
  if(!view || run) return;
  const {ox,oy,r,half} = view, dx=e.offsetX-ox, dy=oy-e.offsetY;
  if(Math.max(Math.abs(dx),Math.abs(dy))>r) return;
  const pair=[];
  for(const [key,center,delta] of [["x",device.cx,dx],["y",device.cy,dy]]) {
    const tick=Math.round((center+delta*half/r)*50);
    const value=(Math.min(Math.floor((center+half)*50),Math.max(Math.ceil((center-half)*50),tick))/50).toFixed(2);
    if(inPath()) pair.push(value);
    else $(key).value=value;
  }
  if(inPath()) {
    if(circleMode()) {
      if(pickingRadius) {
        const radius=Math.hypot(pair[0]-$("cx").valueAsNumber,pair[1]-$("cy").valueAsNumber);
        $("radius").value=(Math.round(radius*50)/50).toFixed(2);
      } else {
        [$("cx").value,$("cy").value]=pair;
      }
      pickingRadius=!pickingRadius;
      resetPath();
      return;
    }
    const input=$("vertices");
    input.value=(input.value.trimEnd()+"\n"+pair.join(", ")).trimStart();
    input.scrollTop=input.scrollHeight;
    resetPath();
    return;
  }
  refresh();
};
$("center").onclick = () => {
  $("x").value=Math.round(device.cx*50)/50;
  $("y").value=Math.round(device.cy*50)/50;
  refresh();
};
new ResizeObserver(draw).observe($("plane"));

function preparePath() {
  const z=$("z").valueAsNumber, hz=$("hz").valueAsNumber, id=pointId();
  const circle=circleMode(), repeat=$("repeat").checked;
  $("lineInputs").hidden=$("lineStep").hidden=circle;
  $("circleInputs").hidden=$("circleStep").hidden=!circle;
  $("startPath").textContent=repeat?"开始循环":"开始下发";
  $("pathHelp").textContent=circle?"每圈点数决定圆的细分精度。":
    "间距 0 按原始点发送，正值按线段插值。";
  const summary=$("summary");
  $("startPath").disabled=true;
  vertices=[]; planned=[];
  try {
    const check=([x,y],i)=>{
      try { pointPayload(id,[x,y,z],device); }
      catch(e) { throw Error("第 "+(i+1)+" 点 · "+e.message); }
    };
    let result;
    if(circle) {
      const cx=$("cx").valueAsNumber, cy=$("cy").valueAsNumber, r=$("radius").valueAsNumber;
      result=circlePath(cx,cy,r,$("samples").valueAsNumber,$("direction").value==="cw");
      // Validate extrema even if the sample count isn't a multiple of four.
      for(const [x,y] of [[cx+r,cy],[cx-r,cy],[cx,cy+r],[cx,cy-r]]) {
        pointPayload(id,[x,y,z],device);
      }
    } else {
      vertices=parsePath($("vertices").value);
      vertices.forEach(check);
      result=planPath(vertices,$("step").valueAsNumber,$("closed").checked);
      if(repeat) {
        const cycle=loopPath(result);
        $("pathHelp").textContent=cycle===result?"闭合路径沿原方向连续运行。":"开放路径沿原路往返，避免直接跳回起点。";
        result=cycle;
      }
    }
    result.forEach(check);
    planned=result;
    if (!(hz>=.1 && hz<=500)) throw Error("下发频率范围为 0.1 至 500 Hz");
    summary.className="packet";
    const duration=((planned.length-1)/hz).toFixed(2);
    summary.textContent=code(id)+" · "+(repeat?
      (planned.length-1)+" 点/周期 · 约 "+duration+" s/周期":
      planned.length+" 点 · 预计 "+duration+" s");
    $("startPath").disabled=!port || !!pending || !synced || !device.ready || !device.ids.includes(id);
    if($("startPath").disabled && !pending) summary.textContent+=" · 需连接并同步就绪设备";
  } catch(e) {
    summary.className="packet"+(!circle && !$("vertices").value.trim()?"":" error");
    summary.textContent=e.message;
  }
  if(lastAck>planned.length) lastAck=0;
  $("progress").max=(planned.length-(repeat?1:0))||1;
  $("progress").value=lastAck;
}
function resetPath() {
  lastAck=0;
  $("pathStatus").textContent="";
  refresh();
}
function reportPath(job,reason="",failed=false) {
  lastAck=job.progress;
  const now=performance.now();
  if(!reason && now-painted<60) return;
  painted=now;
  $("progress").value=lastAck;
  const text=(reason?reason+" · ":"")+(job.repeat?
    "已完成 "+job.laps+" 周期 · 已确认 "+job.done+" 点":"已确认 "+job.done+"/"+job.points.length)+
    (reason && pending?.ack?" · 末点已发，待应答":"")+
    (job.done>1?" · 平均 "+job.rate.toFixed(1)+" Hz":"");
  $("pathStatus").textContent=text;
  $("pathStatus").className=failed?"error":"";
  if(reason) log(text,failed?"error":"rx");
  draw();
}
$("single").onclick=()=>{pathMode=false; refresh();};
$("path").onclick=()=>{pathMode=true; refresh();};
for(const k of ["vertices","hz","step","closed","repeat","direction","samples"]) $(k).oninput=resetPath;
for(const k of ["shape","cx","cy","radius"]) $(k).oninput=()=>{pickingRadius=false;resetPath();};
$("undo").onclick=()=>{
  $("vertices").value=$("vertices").value.trimEnd().split("\n").slice(0,-1).join("\n");
  resetPath();
};
$("clearPath").onclick=()=>{ $("vertices").value=""; resetPath(); };
$("importPath").onclick=()=>$("pathFile").click();
$("pathFile").onchange=async e=>{
  const file=e.target.files[0];
  e.target.value="";
  if(!file) return;
  try {
    if(file.size>1024*1024) throw Error("文件超过 1 MB");
    const text=await file.text();
    parsePath(text);
    if(!run) { $("vertices").value=text; resetPath(); }
  } catch(err) { log("导入失败 · "+err.message,"error"); }
};
$("startPath").onclick=()=>{
  if(run || !inPath() || document.hidden) return;
  preparePath();
  if($("startPath").disabled) return;
  const hz=$("hz").valueAsNumber, z=$("z").valueAsNumber, id=pointId();
  run=new PathRun(planned,hz,([x,y])=>send(id,[x,y,z]),reportPath,(job,reason,failed)=>{
    run=null;
    reportPath(job,reason,failed);
    refresh();
  },$("repeat").checked);
  pickingRadius=false;
  log((circleMode()?"圆形":"折线")+(run.repeat?"循环":"单次")+"下发 "+code(id)+" · "+run.span+" 点 · "+hz+" Hz · Z "+z+" mm","tx");
  painted=0;
  reportPath(run);
  refresh();
  run.next();
};
$("stopPath").onclick=()=>run?.stop("已停止");
document.addEventListener("keydown",e=>{ if(e.key==="Escape") run?.stop("已停止"); });
document.addEventListener("visibilitychange",()=>{ if(document.hidden) run?.stop("页面隐藏，已停止"); });
window.addEventListener("pagehide",()=>run?.stop("页面关闭，已停止"));

function requestBody(id) {
  if(isPoint(id)) return pointPayload(id,coords(),device);
  return descriptor(id).kind==="query" ? new Uint8Array() : parseHex($("hex").value);
}

function showParamInputs(p) {
  $("pCenterX").value = (p.centerX / 50).toFixed(2);
  $("pCenterY").value = (p.centerY / 50).toFixed(2);
  $("pT1").value = String(p.t1);
  $("pT2").value = (p.t2 / 10).toFixed(1);
  $("pTheta").value = (p.thetaMax / 100).toFixed(2);
}

function paramSummary(p) {
  return "原始值 · 0x01 " + p.centerX + " · 0x02 " + p.centerY + " · 0x03 " + p.t1 +
    " · 0x04 " + p.t2 + " · 0x05 " + p.thetaMax + "　｜　Cx " + (p.centerX/50).toFixed(2) +
    " mm，Cy " + (p.centerY/50).toFixed(2) + " mm，T1 " + p.t1 + " µs，T2 " +
    (p.t2/10).toFixed(1) + " ms，θmax " + (p.thetaMax/100).toFixed(2) + "°";
}

function applyParams(p) {
  paramValues = p;
  device = {...device, cx:p.centerX/50, cy:p.centerY/50, thetaMax:p.thetaMax};
  showParamInputs(p);
  $("paramSummary").textContent = paramSummary(p);
  $("paramState").textContent = "参数已同步";
  $("paramState").className = "";
  $("paramLink").className = "";
  $("paramLink").textContent = "已读取参数表（0x01~0x05）";
}

function resetParamsUI() {
  paramValues = null;
  showParamInputs(PARAM_DEFAULTS);
  $("paramSummary").textContent = "读取后显示原始值";
  $("paramState").textContent = "";
  $("paramState").className = "";
  $("paramLink").className = "";
  $("paramLink").textContent = "连接串口后自动读取固件参数表";
}

function readParamInputs() {
  const raw = (id, name, scale, min, max, stepText) => {
    const v = $(id).valueAsNumber;
    if (!Number.isFinite(v)) throw Error(name+" 请填写有效数值");
    const n = Math.round(v * scale);
    if (Math.abs(v * scale - n) > 1e-7) throw Error(name+" 步距应为 "+stepText);
    if (n < min || n > max) throw Error(name+" 超出取值范围");
    return n;
  };
  return {
    centerX: raw("pCenterX", "视场中心 X", 50, 0, 65535, "0.02 mm"),
    centerY: raw("pCenterY", "视场中心 Y", 50, 0, 65535, "0.02 mm"),
    t1: raw("pT1", "稳定等待 T1", 1, 1, 65535, "1 µs"),
    t2: raw("pT2", "灼烧时间 T2", 10, 0, 65535, "0.1 ms"),
    thetaMax: raw("pTheta", "光学半角上限", 100, 1, 65535, "0.01°"),
  };
}

function refreshParams() {
  const supported = synced && device.ids.includes(8) && device.ids.includes(9);
  const disabled = !supported || !port || autoRunning || uploading || !!pending || !!run || writingParams;
  $("paramRead").disabled = disabled;
  $("paramWrite").disabled = disabled;
  for (const id of ["pCenterX","pCenterY","pT1","pT2","pTheta"]) $(id).disabled = disabled;
  if (!synced) $("paramLink").textContent = "连接串口后自动读取固件参数表";
  else if (!supported) $("paramLink").textContent = "当前固件不支持参数读写命令（0x08 / 0x09）";
  else if (!paramValues && $("paramLink").className !== "error")
    $("paramLink").textContent = "固件支持参数表，点击「读取参数」获取当前值";
}

async function loadParams() {
  if (!port || !synced || !device.ids.includes(8)) return null;
  try {
    const body = await sendRaw(8, new Uint8Array(), 1500);
    const p = params(body);
    applyParams(p);
    log("RX  0x08  参数表 · Cx "+device.cx.toFixed(2)+" mm，Cy "+device.cy.toFixed(2)+
      " mm，T1 "+p.t1+" µs，T2 "+(p.t2/10).toFixed(1)+" ms，θmax "+(p.thetaMax/100).toFixed(2)+"°","rx");
    refresh();
    return p;
  } catch (e) {
    $("paramLink").textContent = "参数读取失败：" + e.message;
    $("paramLink").className = "error";
    log("参数读取失败 · " + e.message, "error");
    refresh();
    return null;
  }
}

$("paramRead").onclick = () => loadParams();
$("paramWrite").onclick = async () => {
  if ($("paramWrite").disabled) return;
  let values;
  try { values = readParamInputs(); }
  catch (e) { $("paramState").textContent = e.message; $("paramState").className = "error"; return; }
  const changes = PARAM_KEYS.map((key, i) => ({index:i+1, key, value:values[key]}))
    .filter(entry => !paramValues || paramValues[entry.key] !== entry.value);
  if (!changes.length) {
    $("paramState").textContent = "参数未变化";
    $("paramState").className = "";
    return;
  }
  writingParams = true;
  refresh();
  $("paramState").textContent = "正在写入 "+changes.length+" 项参数…";
  $("paramState").className = "";
  try {
    for (const entry of changes) {
      const body = await sendRaw(9, paramPayload(entry.index, entry.value), 5000);
      if (body.length !== 1) throw Error("设置参数应答格式错误");
      if (body[0] !== 0)
        throw Error(({2:"载荷长度错误",6:"参数索引/数值无效或写入失败"}[body[0]]) || "设置参数失败码 "+body[0]);
    }
    const next = {...(paramValues || PARAM_DEFAULTS), ...values};
    applyParams(next);
    $("paramState").textContent = "参数已写入并生效";
    log("参数已写入 · "+changes.map(e=>PARAM_NAMES[e.index-1]+"="+e.value).join("、"), "rx");
  } catch (e) {
    $("paramState").textContent = e.message;
    $("paramState").className = "error";
    log("参数写入失败 · " + e.message, "error");
  } finally {
    writingParams = false;
    refresh();
  }
};

function autoSetStatus(id, text, error=false) {
  const el=$(id);
  el.textContent=text;
  el.className=error?"error":"";
}

function autoDetectSettings() {
  return {threshold:+$("autoThreshold").value, channel:$("autoChannel").value};
}

async function autoRefreshCamList() {
  if(!navigator.mediaDevices?.enumerateDevices) return;
  try {
    const devices=await navigator.mediaDevices.enumerateDevices();
    const cams=devices.filter(d=>d.kind==="videoinput");
    const sel=$("autoCamSelect"), current=sel.value;
    sel.replaceChildren(new Option("默认摄像头",""));
    cams.forEach((d,i)=>sel.append(new Option(d.label||("摄像头 "+(i+1)), d.deviceId)));
    if(current && cams.some(d=>d.deviceId===current)) sel.value=current;
  } catch {}
}

async function autoOpenCamera() {
  if(autoRunning) return;
  const md=navigator.mediaDevices;
  if(!md?.getUserMedia) {
    autoSetStatus("autoCamState","当前环境不支持摄像头访问，请使用桌面 Chrome/Edge 打开本页面",true);
    return;
  }
  const id=$("autoCamSelect").value;
  try {
    if(autoStream) autoStream.getTracks().forEach(t=>t.stop());
    autoStream=null;
    const video=$("autoVideo");
    const constraints={audio:false, video:id?{deviceId:{exact:id},width:{ideal:1280},height:{ideal:720}}:{width:{ideal:1280},height:{ideal:720}}};
    const stream=await md.getUserMedia(constraints);
    autoStream=stream;
    video.srcObject=stream;
    await video.play();
    if(!video.videoWidth) await new Promise(resolve=>{video.onloadedmetadata=resolve;});
    const view=$("autoView");
    view.width=video.videoWidth||640;
    view.height=video.videoHeight||360;
    $("autoCamToggle").textContent="关闭摄像头";
    autoSetStatus("autoCamState",`摄像头已打开 · ${view.width}×${view.height}`);
    await autoRefreshCamList();
    const token=++autoCamToken;
    autoPreviewLoop(token);
  } catch(e) {
    if(autoStream) {autoStream.getTracks().forEach(t=>t.stop()); autoStream=null;}
    autoSetStatus("autoCamState","打开摄像头失败："+e.message,true);
  }
  refresh();
}

function autoCloseCamera() {
  if(autoRunning) return;
  autoCamToken++;
  if(autoStream) {autoStream.getTracks().forEach(t=>t.stop()); autoStream=null;}
  const video=$("autoVideo");
  video.srcObject=null;
  $("autoCamToggle").textContent="打开摄像头";
  autoSetStatus("autoCamState","摄像头未打开");
  const view=$("autoView"), ctx=view.getContext("2d");
  ctx.fillStyle="#0c1a22";
  ctx.fillRect(0,0,view.width,view.height);
  autoLastCentroid=null;
  autoMap=null;
  $("autoDetectInfo").textContent="未检测";
  autoSetStatus("autoMapState","开始自动校正时自动探测并建立映射");
  refresh();
}

function autoDrawOverlay(ctx, canvas) {
  const now=performance.now();
  if(now-autoLastDetect>150) {
    autoLastDetect=now;
    try {
      const img=ctx.getImageData(0,0,canvas.width,canvas.height);
      autoLastCentroid=AutoCal.centroid(img,autoDetectSettings());
    } catch { autoLastCentroid=null; }
    const info=$("autoDetectInfo");
    if(!autoLastCentroid) info.textContent="未检测到光斑（可调低阈值或切换通道）";
    else {
      let text=`质心 (${autoLastCentroid.x.toFixed(1)}, ${autoLastCentroid.y.toFixed(1)}) px · 像素 ${autoLastCentroid.count} · 峰值 ${autoLastCentroid.peak}`;
      if(autoMap) {
        try {
          const w=AutoCal.applyH(autoMap.H,autoLastCentroid.x,autoLastCentroid.y);
          text+=` · 坐标 (${w.x.toFixed(2)}, ${w.y.toFixed(2)}) mm`;
        } catch {}
      }
      info.textContent=text;
    }
  }
  if(autoLastCentroid) {
    ctx.strokeStyle="#4de0c5"; ctx.lineWidth=2;
    ctx.beginPath();
    ctx.moveTo(autoLastCentroid.x-12,autoLastCentroid.y); ctx.lineTo(autoLastCentroid.x+12,autoLastCentroid.y);
    ctx.moveTo(autoLastCentroid.x,autoLastCentroid.y-12); ctx.lineTo(autoLastCentroid.x,autoLastCentroid.y+12);
    ctx.stroke();
  }
  if(autoCurrentPx) {
    ctx.strokeStyle="#e08a1d"; ctx.lineWidth=2;
    ctx.beginPath();
    ctx.arc(autoCurrentPx.x,autoCurrentPx.y,9,0,Math.PI*2);
    ctx.stroke();
  }
}

function autoPreviewLoop(token) {
  if(!autoStream || token!==autoCamToken) return;
  const video=$("autoVideo"), view=$("autoView");
  if(video.readyState>=2 && video.videoWidth) {
    if(view.width!==video.videoWidth || view.height!==video.videoHeight) {
      view.width=video.videoWidth; view.height=video.videoHeight;
    }
    const ctx=view.getContext("2d");
    ctx.drawImage(video,0,0,view.width,view.height);
    autoDrawOverlay(ctx,view);
  }
  requestAnimationFrame(()=>autoPreviewLoop(token));
}

async function autoBuildPixelMap(centerX, centerY, probe, z, settle) {
  if(!(probe>0)) throw Error("探测移动距离必须大于零");
  const baseX=AutoCal.quantize(centerX), baseY=AutoCal.quantize(centerY);
  const maxProbe=Math.min(0.4*z-Math.abs(baseX-device.cx), 0.4*z-Math.abs(baseY-device.cy));
  if(!(maxProbe>0)) throw Error("采样中心超出校正表范围，请调整中心坐标");
  const probePoint=async(tx,ty,label)=>{
    if(autoStopFlag) throw Error("已停止");
    const u=(tx-device.cx)/z, v=(ty-device.cy)/z;
    if(Math.abs(u)>0.4 || Math.abs(v)>0.4)
      throw Error(`自动映射探测点「${label}」超出校正表范围，请减小探测移动距离`);
    autoSetStatus("autoStatus",`自动映射探测：${label} (${tx.toFixed(1)}, ${ty.toFixed(1)}) mm`);
    await autoMovePoint(tx,ty,z);
    await new Promise(resolve=>setTimeout(resolve,settle));
    if(autoStopFlag) throw Error("已停止");
    try { return await autoCaptureStable(); }
    catch(e) {
      throw Error(`自动映射探测点「${label}」失败：${e.message}。请确保激光光斑在画面内，或调整探测移动距离`);
    }
  };
  const p0=await probePoint(baseX,baseY,"中心");
  let dist=probe, p1, p2, pxx, pyy, moveX, moveY, lenX=0, lenY=0;
  for(let attempt=0;;++attempt) {
    if(dist>maxProbe+1e-9) dist=maxProbe;
    pxx=AutoCal.quantize(baseX+dist);
    pyy=AutoCal.quantize(baseY+dist);
    moveX=pxx-baseX; moveY=pyy-baseY;
    p1=await probePoint(pxx,baseY,`+X 探测 (${dist} mm)`);
    p2=await probePoint(baseX,pyy,`+Y 探测 (${dist} mm)`);
    lenX=Math.hypot(p1.x-p0.x,p1.y-p0.y);
    lenY=Math.hypot(p2.x-p0.x,p2.y-p0.y);
    if(Math.min(lenX,lenY)>=2) break;
    if(attempt<4 && dist+1e-9<maxProbe) {
      const next=Math.min(dist*2,maxProbe);
      if(next>dist+1e-9) {
        dist=next;
        autoSetStatus("autoStatus",`探测位移较小（X ${lenX.toFixed(2)} px，Y ${lenY.toFixed(2)} px），自动增大探测距离到 ${dist} mm`);
        continue;
      }
    }
    if(Math.min(lenX,lenY)<0.5)
      throw Error(`探测时光斑移动像素过小（X ${lenX.toFixed(2)} px，Y ${lenY.toFixed(2)} px，探测距离 ${dist} mm）。请检查阈值/通道是否对准激光光斑，或确认振镜实际移动`);
    break;
  }
  if(Math.abs(moveX)<1e-9 || Math.abs(moveY)<1e-9)
    throw Error("探测移动距离太小，请增大探测移动距离");
  const pxPerMmX={x:(p1.x-p0.x)/moveX, y:(p1.y-p0.y)/moveX};
  const pxPerMmY={x:(p2.x-p0.x)/moveY, y:(p2.y-p0.y)/moveY};
  let map;
  try {
    map=AutoCal.makeLinearMap({
      originPx:p0, originWorld:{x:baseX,y:baseY},
      pxPerMmX, pxPerMmY,
    });
  } catch(e) {
    throw Error("自动映射失败："+e.message+"。请检查光斑是否随探测点正常移动");
  }
  return {map, centerPx:p0, baseX, baseY, pxPerMmX, pxPerMmY, probeUsed:dist};
}

$("autoCamToggle").onclick=()=>autoStream?autoCloseCamera():autoOpenCamera();
$("autoCamSelect").onchange=()=>{ if(autoStream && !autoRunning) autoOpenCamera(); };
$("autoThreshold").oninput=()=>{
  $("autoThresholdLabel").textContent=$("autoThreshold").value;
  autoLastDetect=0;
};
$("autoChannel").onchange=()=>{ autoLastDetect=0; };

function autoNextFrame() {
  return new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
}

function autoWaitVideoFrames(count=2) {
  const video=$("autoVideo");
  if(video.requestVideoFrameCallback) {
    return new Promise(resolve=>{
      let n=0;
      const cb=()=>{ if(++n>=count) resolve(); else video.requestVideoFrameCallback(cb); };
      video.requestVideoFrameCallback(cb);
    });
  }
  return autoNextFrame();
}

async function autoCaptureCentroid() {
  if(document.hidden) throw Error("页面不可见，无法抓取摄像头画面");
  const video=$("autoVideo");
  if(!autoStream || video.readyState<2) throw Error("摄像头未就绪");
  await autoWaitVideoFrames(2);
  if(!autoOffscreen) autoOffscreen=document.createElement("canvas");
  const w=video.videoWidth, h=video.videoHeight;
  if(autoOffscreen.width!==w || autoOffscreen.height!==h) { autoOffscreen.width=w; autoOffscreen.height=h; }
  const ctx=autoOffscreen.getContext("2d",{willReadFrequently:true});
  ctx.drawImage(video,0,0,w,h);
  const img=ctx.getImageData(0,0,w,h);
  const c=AutoCal.centroid(img,autoDetectSettings());
  if(!c) throw Error("未检测到激光光斑，请确认激光已打开并调整阈值/通道");
  return c;
}

async function autoCaptureStable(minMs=150, maxMs=2000) {
  const start=performance.now();
  let prev=await autoCaptureCentroid(), stableSince=0;
  for(;;) {
    await new Promise(resolve=>setTimeout(resolve,50));
    const cur=await autoCaptureCentroid();
    if(Math.hypot(cur.x-prev.x,cur.y-prev.y)<=0.75) {
      if(!stableSince) stableSince=performance.now();
      if(performance.now()-start>=minMs && performance.now()-stableSince>=80) return cur;
    } else {
      prev=cur;
      stableSince=0;
    }
    if(performance.now()-start>=maxMs) return cur;
  }
}

async function autoMovePoint(x,y,z) {
  const id=pointId();
  const body=pointPayload(id,[x,y,z],device);
  const reply=await sendRaw(id,body,3000,true);
  if(reply.length) throw Error("点命令返回错误码 "+reply[0]);
}

async function autoUploadTable(table, onProgress) {
  let index, result;
  do {
    if(autoStopFlag) throw Error("已停止");
    const body=Grid.packet(table,index);
    const reply=await sendRaw(16,body,15000,true);
    result=Grid.ack(reply,body);
    if(onProgress) onProgress(result);
    index=result.next;
  } while(index<Grid.count);
  device={...device, grid:true};
}

function refreshAuto() {
  const busy=autoRunning || uploading || !!pending || !!run || writingParams;
  for(const id of ["autoCamToggle","autoCamSelect","autoThreshold","autoChannel",
    "autoProbe",
    "autoN","autoCenterX","autoCenterY","autoStepX","autoStepY","autoZ","autoSettle","autoTol","autoMaxIter","autoZeroGrid"])
    $(id).disabled=autoRunning || (id==="autoZeroGrid" && !synced);
  const canStart=!!port && synced && device.ready && !!autoStream && !busy &&
    device.ids.some(x=>x===240||x===241);
  $("autoStart").disabled=!canStart;
  $("autoStop").disabled=!autoRunning;
  $("autoDownloadCsv").disabled=!autoResult || busy;
  $("autoDownloadBin").disabled=!autoResult || busy;
  $("autoUpload").disabled=!autoResult || !port || !synced || !device.ids.includes(16) || busy;
  const canVerify=!!autoResult && !!port && synced && device.ready && !!autoStream && !busy &&
    device.ids.some(x=>x===240||x===241);
  $("autoVerify").disabled=!canVerify;
}

function autoDownloadBytes(name, bytes, type) {
  const url=URL.createObjectURL(new Blob([bytes],{type}));
  const a=document.createElement("a");
  a.href=url; a.download=name; a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}

$("autoStart").onclick=async()=>{
  if(autoRunning) return;
  autoRunning=true;
  autoStopFlag=false;
  autoCurrentPx=null;
  autoResult=null;
  $("autoVerifyState").textContent="";
  $("autoVerifyState").className="";
  $("autoVerifyResult").hidden=true;
  $("autoVerifyResult").textContent="";
  autoSetStatus("autoStatus","准备开始自动校正…");
  refresh();
  try {
    if(!port || !synced) throw Error("请先连接串口并同步设备");
    if(!device.ready) throw Error("XY2 输出未就绪");
    if(!autoStream) throw Error("请先打开摄像头");
    const id=pointId();
    if(id!==241 && id!==240) throw Error("固件不支持点命令");
    const N=$("autoN").valueAsNumber;
    if(!Number.isInteger(N) || N<3 || N>15) throw Error("网格点数应为 3 至 15 的整数");
    const centerX=$("autoCenterX").valueAsNumber, centerY=$("autoCenterY").valueAsNumber;
    const stepX=$("autoStepX").valueAsNumber, stepY=$("autoStepY").valueAsNumber;
    const z=$("autoZ").valueAsNumber, settle=$("autoSettle").valueAsNumber;
    const tol=$("autoTol").valueAsNumber, maxIter=$("autoMaxIter").valueAsNumber;
    if(![centerX,centerY,stepX,stepY,z,settle,tol,maxIter].every(Number.isFinite))
      throw Error("请填写完整的采样设置");
    if(!(stepX>0) || !(stepY>0)) throw Error("采样间距必须大于零");
    if(!(z>0)) throw Error("Z 必须大于零");
    if(!(settle>=0)) throw Error("稳定等待不能为负");
    if(!(tol>0)) throw Error("收敛容差必须大于零");
    if(!Number.isInteger(maxIter) || maxIter<1 || maxIter>20) throw Error("最大迭代应为 1 至 20 的整数");

    if($("autoZeroGrid").checked) {
      if(!device.ids.includes(16)) throw Error("固件不支持 0x10，无法上传全零校正表；请取消勾选或更新固件");
      autoSetStatus("autoStatus","正在上传全零校正表…");
      $("autoProgress").max=Grid.count;
      $("autoProgress").value=0;
      const zero=Grid.parse(new Uint8Array(Grid.count*4));
      await autoUploadTable(zero,r=>{$("autoProgress").value=r.next;});
    }

    const probe=$("autoProbe").valueAsNumber;
    if(!Number.isFinite(probe)) throw Error("请填写有效的探测移动距离");
    autoSetStatus("autoStatus","正在自动探测光斑位置并建立映射…");
    autoMap=null;
    const detected=await autoBuildPixelMap(centerX,centerY,probe,z,settle);
    autoMap=detected.map;
    const p0=detected.centerPx, baseX=detected.baseX, baseY=detected.baseY;
    autoSetStatus("autoMapState",`自动映射已建立 · 探测距离 ${detected.probeUsed} mm · 像素/毫米 ${Math.hypot(detected.pxPerMmX.x,detected.pxPerMmX.y).toFixed(2)} / ${Math.hypot(detected.pxPerMmY.x,detected.pxPerMmY.y).toFixed(2)}`);

    const samples=Array.from({length:N},()=>Array(N).fill(null));
    let done=0, maxErrPx=0, maxIterUsed=0;
    const total=N*N;
    $("autoProgress").max=total;
    $("autoProgress").value=0;
    for(let r=0;r<N;++r) {
      for(let c=0;c<N;++c) {
        if(autoStopFlag) throw Error("已停止");
        const targetX=AutoCal.quantize(baseX+(c-(N-1)/2)*stepX);
        const targetY=AutoCal.quantize(baseY+(r-(N-1)/2)*stepY);
        const u=(targetX-device.cx)/z, v=(targetY-device.cy)/z;
        if(Math.abs(u)>0.4 || Math.abs(v)>0.4)
          throw Error(`节点 (${r+1},${c+1}) 超出校正表范围（|u|,|v| ≤ 0.4）`);
        const desiredPx=AutoCal.applyH(autoMap.inv,targetX,targetY);
        autoSetStatus("autoStatus",`采样 ${done+1}/${total} · 节点 (${r+1},${c+1}) · 目标 (${targetX.toFixed(2)}, ${targetY.toFixed(2)}) mm`);
        let cmdX=targetX, cmdY=targetY, converged=false, lastPx=null, lastErrPx=null, iter=0;
        for(iter=1;iter<=maxIter;++iter) {
          if(autoStopFlag) throw Error("已停止");
          await autoMovePoint(cmdX,cmdY,z);
          await new Promise(resolve=>setTimeout(resolve,settle));
          if(autoStopFlag) throw Error("已停止");
          let ctr=await autoCaptureStable();
          if(iter===1 && Math.hypot(ctr.x-p0.x,ctr.y-p0.y)<=1.5 &&
             Math.hypot(desiredPx.x-p0.x,desiredPx.y-p0.y)>5) {
            let moved=false;
            for(let retry=0;retry<2 && !moved;++retry) {
              await new Promise(resolve=>setTimeout(resolve,250));
              ctr=await autoCaptureStable();
              if(Math.hypot(ctr.x-p0.x,ctr.y-p0.y)>1.5) moved=true;
            }
            if(!moved)
              throw Error("点位下发后光斑位置没有变化（仍与起始光斑重合），请检查阈值/通道是否对准真实激光光斑，并确认振镜已上电、点命令生效");
          }
          autoCurrentPx=ctr;
          const errPx={x:ctr.x-desiredPx.x, y:ctr.y-desiredPx.y};
          lastPx={x:ctr.x, y:ctr.y};
          lastErrPx=errPx;
          if(Math.hypot(errPx.x,errPx.y)<=tol) {converged=true;break;}
          const dmmX=-(autoMap.Minv[0]*errPx.x + autoMap.Minv[1]*errPx.y);
          const dmmY=-(autoMap.Minv[2]*errPx.x + autoMap.Minv[3]*errPx.y);
          const nx=AutoCal.quantize(cmdX+dmmX), ny=AutoCal.quantize(cmdY+dmmY);
          if(Math.abs(nx-targetX)>200 || Math.abs(ny-targetY)>200)
            throw Error(`节点 (${r+1},${c+1}) 修正量异常：目标像素 (${desiredPx.x.toFixed(1)}, ${desiredPx.y.toFixed(1)})，实测像素 (${ctr.x.toFixed(1)}, ${ctr.y.toFixed(1)})，误差 (${errPx.x.toFixed(1)}, ${errPx.y.toFixed(1)}) px`);
          cmdX=nx; cmdY=ny;
        }
        if(!converged)
          throw Error(`节点 (${r+1},${c+1}) 未收敛：像素误差 (${lastErrPx.x.toFixed(1)}, ${lastErrPx.y.toFixed(1)}) px（容差 ${tol} px，最大迭代 ${maxIter}）`);
        const du=(targetX-cmdX)/z*1e6, dv=(targetY-cmdY)/z*1e6;
        if(Math.abs(Math.round(du))>32767 || Math.abs(Math.round(dv))>32767)
          throw Error(`节点 (${r+1},${c+1}) 补偿量超出 int16 范围`);
        const errPx=Math.hypot(lastErrPx.x,lastErrPx.y);
        if(errPx>maxErrPx) maxErrPx=errPx;
        if(iter>maxIterUsed) maxIterUsed=iter;
        samples[r][c]={
          targetX, targetY, cmdX, cmdY,
          desiredPxX:desiredPx.x, desiredPxY:desiredPx.y,
          actualPxX:lastPx.x, actualPxY:lastPx.y,
          errPxX:lastErrPx.x, errPxY:lastErrPx.y,
          deltaU:Math.round(du), deltaV:Math.round(dv), iterations:iter,
        };
        done++;
        $("autoProgress").value=done;
        $("autoResultText").textContent=`采样 ${done}/${total} · 当前最大像素残差 ${maxErrPx.toFixed(2)} px`;
      }
    }
    const built=AutoCal.buildTable({samples,count:N,deviceCx:device.cx,deviceCy:device.cy,z});
    const table=Grid.parse(built.bytes);
    autoResult={table,samples,count:N,maxErrPx,maxIterUsed,bounds:built.bounds,maxAbs:built.maxAbs,
      z,map:autoMap,frameWidth:$("autoVideo").videoWidth,frameHeight:$("autoVideo").videoHeight};
    $("autoResultText").textContent=`完成 ${total} 点 · 最大像素残差 ${maxErrPx.toFixed(2)} px · 最多迭代 ${maxIterUsed} 次 · 最大补偿 ${built.maxAbs} × 10⁻⁶ · 未测区域填 0`;
    $("autoVerifyState").textContent="校正表已生成；上传到设备后可点击「验证 7×7 点」";
    $("autoVerifyState").className="";
    autoSetStatus("autoStatus","自动校正完成，可下载或上传校正表");
    log(`自动校正完成 · ${N}×${N} 点 · 最大像素残差 ${maxErrPx.toFixed(2)} px`,"rx");
  } catch(e) {
    if(autoStopFlag) autoSetStatus("autoStatus","已停止自动校正");
    else autoSetStatus("autoStatus",e.message,true);
    log((autoStopFlag?"自动校正已停止":"自动校正失败")+" · "+e.message,"error");
  } finally {
    autoRunning=false;
    autoCurrentPx=null;
    refresh();
  }
};

$("autoVerify").onclick=async()=>{
  if(autoRunning || !autoResult) return;
  autoRunning=true;
  autoStopFlag=false;
  autoCurrentPx=null;
  $("autoVerifyState").textContent="准备验证…";
  $("autoVerifyState").className="";
  $("autoVerifyResult").hidden=true;
  $("autoVerifyResult").textContent="";
  autoSetStatus("autoStatus","开始验证当前校正表…");
  refresh();
  try {
    if(!port || !synced) throw Error("请先连接串口并同步设备");
    if(!device.ready) throw Error("XY2 输出未就绪");
    if(!autoStream) throw Error("请先打开摄像头");
    const video=$("autoVideo");
    if(!autoResult.map || video.videoWidth!==autoResult.frameWidth || video.videoHeight!==autoResult.frameHeight)
      throw Error("摄像头分辨率已变化或映射丢失，请重新执行自动校正");
    const map=autoResult.map;
    const z=autoResult.z;
    const settle=$("autoSettle").valueAsNumber;
    const tol=$("autoTol").valueAsNumber;
    if(!Number.isFinite(settle) || settle<0) throw Error("稳定等待设置无效");
    if(!Number.isFinite(tol) || tol<=0) throw Error("收敛容差设置无效");
    const flat=[];
    for(let r=0;r<autoResult.count;++r)
      for(let c=0;c<autoResult.count;++c)
        flat.push({r,c,s:autoResult.samples[r][c]});
    const total=flat.length;
    $("autoProgress").max=total;
    $("autoProgress").value=0;
    let maxPx=0, sumPx=0, maxMm=0, failed=0;
    const lines=[];
    for(let i=0;i<flat.length;++i) {
      if(autoStopFlag) throw Error("已停止");
      const {r,c,s}=flat[i];
      autoSetStatus("autoStatus",`验证 ${i+1}/${total} · 节点 (${r+1},${c+1}) · 目标 (${s.targetX.toFixed(2)}, ${s.targetY.toFixed(2)}) mm`);
      await autoMovePoint(s.targetX,s.targetY,z);
      await new Promise(resolve=>setTimeout(resolve,settle));
      if(autoStopFlag) throw Error("已停止");
      let ctr;
      try { ctr=await autoCaptureStable(); }
      catch(e) { throw Error(`验证节点 (${r+1},${c+1}) 失败：${e.message}`); }
      autoCurrentPx=ctr;
      const desired={x:s.desiredPxX,y:s.desiredPxY};
      const ex=ctr.x-desired.x, ey=ctr.y-desired.y;
      const errPx=Math.hypot(ex,ey);
      const world=AutoCal.applyH(map.H,ctr.x,ctr.y);
      const errMm=Math.hypot(world.x-s.targetX,world.y-s.targetY);
      const ok=errPx<=tol;
      if(!ok) failed++;
      if(errPx>maxPx) maxPx=errPx;
      if(errMm>maxMm) maxMm=errMm;
      sumPx+=errPx;
      lines.push(`${ok?"OK  ":"FAIL"} (${r+1},${c+1}) 目标 (${s.targetX.toFixed(1)}, ${s.targetY.toFixed(1)}) mm · 像素误差 (${ex.toFixed(2)}, ${ey.toFixed(2)}) = ${errPx.toFixed(2)} px ≈ ${errMm.toFixed(2)} mm`);
      $("autoProgress").value=i+1;
      $("autoVerifyState").textContent=`验证中 ${i+1}/${total} · 当前最大 ${maxPx.toFixed(2)} px`;
      $("autoVerifyResult").hidden=false;
      $("autoVerifyResult").textContent=lines.join("\n");
    }
    const avgPx=sumPx/total;
    const pass=total-failed;
    $("autoVerifyState").textContent=`验证完成 · 通过 ${pass}/${total}（≤ ${tol} px）· 最大 ${maxPx.toFixed(2)} px · 平均 ${avgPx.toFixed(2)} px · 约 ${maxMm.toFixed(2)} mm`;
    $("autoVerifyState").className=failed?"error":"";
    autoSetStatus("autoStatus",failed?`验证完成：${failed} 个点超出像素容差`:"验证完成：全部点在容差内");
    log(`自动校正验证完成 · ${pass}/${total} 通过 · 最大 ${maxPx.toFixed(2)} px`,"rx");
  } catch(e) {
    if(autoStopFlag) {
      autoSetStatus("autoStatus","已停止验证");
      $("autoVerifyState").textContent="验证已停止";
    } else {
      autoSetStatus("autoStatus",e.message,true);
      $("autoVerifyState").textContent=e.message;
      $("autoVerifyState").className="error";
    }
    log((autoStopFlag?"自动校正验证已停止":"自动校正验证失败")+" · "+e.message,"error");
  } finally {
    autoRunning=false;
    autoCurrentPx=null;
    refresh();
  }
};

$("autoStop").onclick=()=>{
  if(!autoRunning) return;
  autoStopFlag=true;
  autoSetStatus("autoStatus","正在停止…");
};

$("autoDownloadCsv").onclick=()=>{
  if(!autoResult) return;
  autoDownloadBytes("autocal-81x81.csv",AutoCal.tableToCsv(autoResult.table.bytes),"text/csv");
};
$("autoDownloadBin").onclick=()=>{
  if(!autoResult) return;
  autoDownloadBytes("autocal-81x81.bin",autoResult.table.bytes,"application/octet-stream");
};
$("autoUpload").onclick=async()=>{
  if(!autoResult || autoRunning) return;
  autoRunning=true;
  autoStopFlag=false;
  autoSetStatus("autoStatus","正在上传自动校正表…");
  $("autoProgress").max=Grid.count;
  $("autoProgress").value=0;
  refresh();
  try {
    await autoUploadTable(autoResult.table,r=>{$("autoProgress").value=r.next;});
    autoSetStatus("autoStatus","校正表已上传并生效");
    $("autoVerifyState").textContent="校正表已上传；点击「验证 7×7 点」检查当前表中的实际落点误差";
    $("autoVerifyState").className="";
    log("自动校正表已上传 · 最大补偿 "+autoResult.maxAbs+" × 10⁻⁶","rx");
  } catch(e) {
    if(autoStopFlag) autoSetStatus("autoStatus","已停止上传");
    else autoSetStatus("autoStatus","上传失败："+e.message,true);
    log("自动校正表上传失败 · "+e.message,"error");
  } finally {
    autoRunning=false;
    refresh();
    if(port && synced) send(1);
  }
};

function gridProgress(next,saved) {
  $("gridProgress").value=next;
  $("gridSaved").value=saved;
  $("gridCount").textContent=next+" / "+Grid.count;
  $("savedCount").textContent=saved+" / "+Grid.count;
}

function refreshGrid() {
  const supported=synced && device.ids.includes(16);
  $("gridLink").textContent=!synced?"连接串口后自动检查固件支持。":
    supported?"已支持 0x10 · 每帧最多 13 个节点":"当前固件不支持校正表更新";
  $("gridSend").disabled=!gridFile || !supported || !port || !!pending || !!run || uploading || autoRunning;
  $("gridPause").disabled=!uploading || pauseGrid;
  $("gridFile").disabled=uploading || autoRunning;
  for(const btn of $("nav").children) btn.disabled=uploading || autoRunning;
}

$("gridTemplate").onclick=()=>{
  const rows=["row,col,du,dv"];
  for(let i=0;i<Grid.count;i++) rows.push([Math.floor(i/81),i%81,"",""].join(","));
  const a=document.createElement("a");
  a.href=URL.createObjectURL(new Blob([rows.join("\r\n")],{type:"text/csv"}));
  a.download="calibration-81x81.csv";
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),1000);
};

$("gridFile").onchange=async e=>{
  const file=e.target.files[0];
  gridFile=null;
  gridProgress(0,0);
  refreshGrid();
  $("gridState").textContent="等待更新";
  $("gridState").className="";
  $("gridMap").hidden=true;
  $("gridScale").textContent="";
  const details=$("gridDetails");
  details.textContent="等待选择文件";
  details.className="packet";
  if(!file) return;
  try {
    if(file.size>1024*1024) throw Error("文件超过 1 MB");
    if(!/\.(bin|csv|txt)$/i.test(file.name)) throw Error("请选择 CSV、TXT 或 BIN");
    const data=await (/\.bin$/i.test(file.name)?file.arrayBuffer():file.text());
    if(file!==$("gridFile").files[0]) return;
    gridFile=Grid.parse(data);
    const v=new DataView(gridFile.bytes.buffer), values=[];
    for(let i=0;i<Grid.count;i++) values.push(Math.hypot(v.getInt16(i*4,true),v.getInt16(i*4+2,true)));
    const peak=Math.max(...values), ctx=$("gridMap").getContext("2d");
    values.forEach((n,i)=>{
      ctx.fillStyle="hsl(174 66% "+(96-67*n/(peak||1))+"%)";
      ctx.fillRect(i%81,80-Math.floor(i/81),1,1);
    });
    $("gridMap").hidden=false;
    $("gridScale").textContent="颜色越深，补偿幅值越大 · 峰值 "+peak.toFixed(2)+" × 10⁻⁶";
    details.textContent="6,561 节点 · 26,244 字节 · CRC32 "+gridFile.id.toString(16).padStart(8,"0").toUpperCase();
  } catch(err) {
    gridFile=null;
    details.className="packet error";
    details.textContent=err.message;
  }
  refreshGrid();
};

$("gridPause").onclick=()=>{
  pauseGrid=true;
  $("gridState").textContent="当前帧应答后暂停";
  refreshGrid();
};

$("gridSend").onclick=async()=>{
  if($("gridSend").disabled) return;
  uploading=true;
  pauseGrid=false;
  refresh();
  const state=$("gridState");
  state.className="";
  state.textContent="正在查询已保存进度…";
  try {
    let index;
    do {
      const body=Grid.packet(gridFile,index);
      const result=Grid.ack(await send(16,null,body),body);
      gridProgress(result.next,result.saved);
      if(index===undefined) log("网格更新 · 从节点 "+result.next+" 开始","tx");
      index=result.next;
      if(index===Grid.count) {
        state.textContent="校正表已校验并生效";
        device.grid=true;
        break;
      }
      state.textContent=pauseGrid? "已暂停 · 可从节点 "+result.saved+" 续传":"传输中 · "+(index/Grid.count*100).toFixed(1)+"%";
    } while(!pauseGrid);
    log(state.textContent,"rx");
  } catch(err) {
    state.textContent=err.message+"，可重新连接后续传";
    state.className="error";
    log(state.textContent,"error");
  } finally {
    uploading=false;
    refresh();
    if(port && $("gridSaved").value===Grid.count) await send(1);
  }
};

function refresh() {
  refreshGrid();
  refreshParams();
  refreshAuto();
  const id=current(), point=isPoint(id), cmd=descriptor(id);
  $("status").textContent = uploading ? "校正表更新中" : run ? "轨迹下发中" : pending ? "等待 "+code(pending.id)+" 应答" : port ? "串口已连接" : "离线预览";
  $("status").className=port?"on":"";
  $("link").textContent=port?"已连接 · USB 串口":"未连接设备";
  $("connect").textContent=port?"断开连接":"连接串口";
  $("connect").disabled=connecting || autoRunning;
  $("crc").disabled=!!port || connecting;
  $("notice").textContent = "场中心 ("+device.cx.toFixed(2)+", "+device.cy.toFixed(2)+") mm  ·  "+
    (device.grid?"已配置校正表":"理想 TAN 映射")+"  ·  "+
    (!synced?(device===defaults?"设备状态未同步，当前显示默认参数":"旧版固件，仅支持非负坐标，场中心与输出状态未知"):device.ready?"XY2 正在输出，无到位反馈":"XY2 输出未就绪，可试算或重新同步");
  $("source").textContent = synced?"来自设备命令表":device===defaults?"本地命令定义":"旧版固件兼容列表";
  $("sync").disabled=uploading || autoRunning || !port || !!pending || !!run;
  $("list").replaceChildren();
  for(const key of device.ids) {
    const btn=document.createElement("button");
    btn.textContent=code(key)+"　"+descriptor(key).name;
    btn.className=key===selected?"selected":"";
    btn.onclick=()=>{selected=key;refresh();};
    $("list").append(btn);
  }
  $("cmdTitle").textContent=code(id)+"　"+cmd.name;
  $("hint").textContent=cmd.hint;
  $("payload").hidden=cmd.kind!=="hex";
  $("fields").hidden=!point;
  $("fields").classList.toggle("pathOnly",inPath());
  $("singleIntro").hidden=inPath();
  $("pathPanel").hidden=!inPath();
  $("actions").hidden=inPath();
  $("planeHint").textContent=run?(run.repeat?"循环下发 · Esc 停止":"下发中 · Esc 停止"):
    inPath()?(circleMode()?(pickingRadius?"单击确定半径 · mm":"单击设置圆心 · mm"):"单击添加路径点 · mm"):"单击选点 · 单位 mm";
  $("legend").textContent=inPath()?"橙色起点 · 绿色已入队":"◉ 目标点";
  $("single").setAttribute("aria-pressed",String(!pathMode));
  $("path").setAttribute("aria-pressed",String(pathMode));
  $("pathInputs").disabled=$("z").disabled=$("single").disabled=!!run;
  $("stopPath").disabled=!run;
  if(inPath() && !run) preparePath();
  $("center").hidden=!point;
  $("mode").textContent=code(id);
  $("send").textContent=id===2?"仅试算位置字（不移动）":point?"发送目标点":"发送命令";
  $("send").disabled=uploading || autoRunning || id===16 || !port || !!pending || device===defaults || !device.ids.includes(id) ||
    (synced && !device.ready && (id===240 || id===241));
  try {
    $("preview").textContent="TX  "+hex(pack(id,requestBody(id),$("crc").checked));
    $("preview").className="packet";
  } catch(e) {
    $("preview").textContent=e.message;
    $("preview").className="packet error";
    $("send").disabled=true;
  }
  draw();
}
for(const k of ["x","y","z","hex","crc"]) $(k).oninput=()=>inPath()?resetPath():refresh();

const pages = document.querySelectorAll("main > section[data-title]");
function show(id) {
  if (id!==page && run) run.stop("切换页面，已停止");
  page=id;
  for(const section of pages) {
    section.hidden=section.id!==id;
    $("nav-"+section.id).className=section.hidden?"":"selected";
  }
  $("title").textContent=$(id).dataset.title;
  if(id==="move" || id==="console") {
    const target=id==="move"?document.querySelector("#move .panel"):$("editor");
    if (id==="move") $("pathPanel").before($("fields"),$("actions"));
    else target.append($("fields"),$("actions"));
  }
  refresh();
}
for(const section of pages) {
  const button=document.createElement("button"), icon=document.createElement("b");
  button.id="nav-"+section.id;
  icon.textContent=section.dataset.icon;
  button.append(icon,section.dataset.title);
  button.onclick=()=>show(section.id);
  $("nav").append(button);
}

function feedback(id,body,request) {
  if(id===0) {
    if(hex(body)!==hex(request)) throw Error("回显内容不一致");
    return "回显一致 · "+body.length+" 字节";
  }
  if(id===8) {
    const p=params(body);
    applyParams(p);
    return "参数 Cx="+(p.centerX/50).toFixed(2)+" mm，Cy="+(p.centerY/50).toFixed(2)+
      " mm，T1="+p.t1+" µs，T2="+(p.t2/10).toFixed(1)+" ms，θmax="+(p.thetaMax/100).toFixed(2)+"°";
  }
  if(id===9) {
    if(body.length!==1) throw Error("设置参数应答格式错误");
    if(body[0]===0) return "参数已写入并生效";
    throw Error(({2:"载荷长度错误",6:"参数索引/数值无效或写入失败"}[body[0]]) || "设备错误 "+hex(body));
  }
  if(body.length===1 && (id===1 || isPoint(id))) {
    if(id===1 && body[0]===1) {
      device={...defaults,ids:[0,240]};
      synced=false;
      selected=0;
      return "旧版固件不支持查询，已切换为 F0 无符号模式";
    }
    if (body[0]===5) device.ready=false;
    throw Error(({1:"未注册命令",2:"载荷长度错误",3:"缓冲区已满",4:"靶距无效、表外或角度超限",5:"XY2 输出未就绪"})[body[0]] || "设备错误 "+hex(body));
  }
  if(id===1) {
    const thetaMax=paramValues ? paramValues.thetaMax : PARAM_DEFAULTS.thetaMax;
    device={...info(body), thetaMax};
    synced=true;
    if(!device.ids.includes(selected)) selected=device.ids[0];
    if(device.ids.includes(8)) setTimeout(()=>{
      if(port && synced && !pending && !uploading && !run) loadParams();
    },0);
    return "已同步 "+device.ids.length+" 条命令 · "+device.ids.map(code).join(" ");
  }
  if(id===2) {
    if(body.length!==4) throw Error("位置字应答格式错误");
    const v=new DataView(body.buffer,body.byteOffset,4);
    return "试算 WX = "+v.getUint16(0,true)+"，WY = "+v.getUint16(2,true)+" · 未下发运动，请在「视平面点动」发送目标点";
  }
  if(isPoint(id)) {
    if(body.length) throw Error("目标点应答格式错误");
    return "已入点队列 · 无到位反馈";
  }
  return "已应答 · "+body.length+" 字节";
}

function receive({id,body,raw}) {
  const prefix="RX  "+code(id)+"  "+hex(raw)+"　";
  if(!pending || pending.id!==id) return log(prefix+"未匹配请求","error");
  const req=pending;
  clearTimeout(req.timer);
  pending=null;
  if(req.rawReply) {
    req.ack.resolve(body);
    return;
  }
  if(req.grid) {
    req.ack.resolve(body);
    return;
  }
  if(req.ack) {
    try {
      const result=feedback(id,body,req.body);
      if(!run) log(prefix+"停止前发送的末点 · "+result,"rx");
      req.ack.resolve();
    }
    catch(e) { log(prefix+e.message,"error"); req.ack.reject(e); }
    if(!run) {
      $("pathStatus").textContent=$("pathStatus").textContent.replace("末点已发，待应答","末点反馈见记录");
      refresh();
    }
    return;
  }
  try { log(prefix+feedback(id,body,req.body),"rx"); }
  catch(e) { log(prefix+e.message,"error"); }
  refresh();
}

async function sendRaw(id, body, timeout=1500, quiet=false) {
  if(!port || pending) throw Error("串口未连接或正在等待应答");
  if(uploading || run) throw Error("当前正在下发或更新，请稍后重试");
  const active=port, raw=pack(id,body,$("crc").checked);
  let writer;
  try {
    writer=active.writable.getWriter();
    const timer=setTimeout(()=>{
      log(code(id)+" 应答超时，已断开以避免迟到应答错配，请检查 CRC 和固件","error");
      disconnect();
    },timeout);
    pending={id,body,timer,rawReply:true};
    const ack=new Promise((resolve,reject)=>{pending.ack={resolve,reject};});
    ack.catch(()=>{});
    if(!quiet) {
      log("TX  "+code(id)+"  "+hex(raw),"tx");
      refresh();
    }
    await writer.write(raw);
    return await ack;
  } catch(e) {
    if(port===active && pending) {
      log(e.message,"error");
      disconnect();
    }
    throw e;
  } finally { writer?.releaseLock(); }
}

async function send(id,xyz,gridBody) {
  if(autoRunning) {
    if(xyz || gridBody) throw Error("自动校正进行中，请先停止");
    return;
  }
  if(!port || pending || (run && !xyz) || (uploading && !gridBody)) {
    if(xyz || gridBody) throw Error("串口未连接或正在等待应答");
    return;
  }
  const active=port;
  let writer;
  try {
    const body=gridBody || (xyz?pointPayload(id,xyz,device):requestBody(id)), raw=pack(id,body,$("crc").checked);
    writer=active.writable.getWriter();
    const timer=setTimeout(()=>{
      log(code(id)+" 应答超时，已断开以避免迟到应答错配，请检查 CRC 和固件","error");
      disconnect();
    },gridBody?15000:1500);
    pending={id,body,timer,grid:!!gridBody};
    if(xyz || gridBody) {
      const ack=new Promise((resolve,reject)=>{pending.ack={resolve,reject};});
      const [,response]=await Promise.all([writer.write(raw),ack]);
      return response;
    } else {
      log("TX  "+code(id)+"  "+hex(raw)+(isPoint(id)?"　目标 ("+coords().join(", ")+") mm":""),"tx");
      refresh();
      await writer.write(raw);
    }
  } catch(e) {
    if(port===active && pending) {
      log(e.message,"error");
      disconnect();
    }
    if(xyz || gridBody) throw e;
  } finally { writer?.releaseLock(); }
}
async function disconnect() {
  if(!port) return;
  const active=port, stream=reader;
  port=reader=null;
  connecting=true;
  clearTimeout(pending?.timer);
  pending?.ack?.reject(Error("串口已断开"));
  pending=null;
  run?.stop("串口断开，已停止",true);
  device=defaults; synced=false; selected=0;
  resetParamsUI();
  refresh();
  try { await stream?.cancel(); } catch {}
  try { await active.close(); } catch(e) { log(e.message,"error"); }
  connecting=false;
  refresh();
}
async function readLoop(active,stream) {
  const decoder=new Decoder($("crc").checked);
  try {
    while(port===active) {
      const {done,value}=await stream.read();
      if(done || port!==active) break;
      for(const packet of decoder.push(value)) receive(packet);
    }
  } catch(e) { if(port===active) log(e.message,"error"); }
  finally {
    stream.releaseLock();
    if(port===active) await disconnect();
  }
}
$("connect").onclick=async()=>{
  if(port) return disconnect();
  if(!navigator.serial) return log("请使用桌面 Chrome 或 Edge 打开本地网页，允许串口访问","error");
  connecting=true;
  refresh();
  try {
    const active=await navigator.serial.requestPort();
    await active.open({baudRate:115200});
    port=active;
    reader=active.readable.getReader();
    readLoop(active,reader);
    log("串口已连接 · 115200 8N1");
    await send(1);
  } catch(e) {
    if(e.name!=="NotFoundError") log(e.message,"error");
    await disconnect();
  } finally { connecting=false; refresh(); }
};
$("sync").onclick=()=>send(1);
$("send").onclick=()=>send(current());
show("move");
log("就绪 · 选点只更新预览，点击发送后才会下发。");
