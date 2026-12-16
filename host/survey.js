"use strict";
// V1.2 §5–7. Input and residuals are in mm on the reference plane.
// The model takes normalized coordinates. No correction is applied to outgoing motion.
const Survey=(()=>{
  const axis=[-400,-300,-150,0,150,300,400];
  const header="id,cmd_x,cmd_y,measured_x,measured_y";
  const checkHeader="id,target_x,target_y,measured_x,measured_y";
  const zRef=1000, angleLsbRad=1e-6, limit=Math.tan(22*Math.PI/180);
  function template() {
    const rows=[header];
    for(const y of axis) for(const x of axis) rows.push([rows.length,x,y,"",""].join(","));
    return rows.join("\r\n");
  }
  function parse(csv,expected) {
    const lines=csv.trim().split(/\r?\n/);
    if(lines.shift().replace(/\s/g,"").toLowerCase()!==expected) throw Error("请保留模板表头 "+expected);
    if(!lines.length) throw Error("未找到测量点");
    const ids=new Set();
    return lines.map((line,i)=>{
      const fields=line.split(",").map(x=>x.trim());
      if(fields.length!==5 || fields.some(x=>!/^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(x)))
        throw Error("第 "+(i+2)+" 行需要点号和四个数值，请检查空白或非数字字段");
      const values=fields.map(Number), id=values[0];
      if(!values.every(Number.isFinite) || !Number.isSafeInteger(id) || id<1 || ids.has(id))
        throw Error("第 "+(i+2)+" 行点号重复或数值无效");
      ids.add(id);
      return values;
    });
  }
  const basis=(u,v)=>[1,u,v,u*u,v*v,u*v];
  const dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0);
  // The validated 7 x 7 design has six independent columns. Reuse QR for both axes.
  function leastSquares(rows,errors) {
    const q=[],r=[];
    for(let j=0;j<6;j++) {
      let col=rows.map(row=>row[j]);
      r[j]=[];
      for(let i=0;i<j;i++) {
        r[i][j]=dot(q[i],col);
        col=col.map((v,k)=>v-r[i][j]*q[i][k]);
      }
      r[j][j]=Math.hypot(...col);
      if(r[j][j]<1e-10) throw Error("样本无法确定二次模型");
      q.push(col.map(x=>x/r[j][j]));
    }
    return errors.map(e=>{
      const a=q.map(col=>dot(col,e));
      for(let i=5;i>=0;i--) {
        for(let j=i+1;j<6;j++) a[i]-=r[i][j]*a[j];
        a[i]/=r[i][i];
      }
      return a;
    });
  }
  function stats(errors) {
    let peak=0,sum=0;
    for(const e of errors) {
      if(!Number.isFinite(e)) throw Error("计算超出范围，请核对单位");
      peak=Math.max(peak,e);
      sum+=e*e;
    }
    return {max:peak,rms:Math.sqrt(sum/errors.length)};
  }
  function generate(csv) {
    const samples=parse(csv,header);
    if(samples.length!==49) throw Error("需要完整的 49 个采样点");
    const seen=new Set();
    for(const [id,x,y] of samples) {
      if(!axis.includes(x) || !axis.includes(y) || seen.has(x+","+y))
        throw Error("点 "+id+" 的指令坐标重复或不在模板网格上");
      seen.add(x+","+y);
    }
    const rows=samples.map(([,x,y])=>basis(x/zRef,y/zRef));
    const errors=[1,2].map(i=>samples.map(s=>(s[i+2]-s[i])/zRef));
    const [a,b]=leastSquares(rows,errors);
    const residual=stats(rows.map((row,i)=>zRef*Math.hypot(dot(a,row)-errors[0][i],dot(b,row)-errors[1][i])));
    const bytes=new Uint8Array(81*81*4), data=new DataView(bytes.buffer);
    let maxBack=0,peak=0;
    for(let i=0;i<81*81;i++) {
      const u=(i%81-40)/100,v=(Math.floor(i/81)-40)/100;
      let x=u,y=v,converged=false;
      for(let n=0;n<40;n++) {
        const row=basis(x,y);
        const nx=u-dot(a,row),ny=v-dot(b,row);
        const step=Math.max(Math.abs(nx-x),Math.abs(ny-y));
        x=nx;y=ny;
        if(step<1e-10) { converged=true; break; }
      }
      // Inverse command angle minus ideal angle, in signed microradians.
      const dx=Math.round((Math.atan(x)-Math.atan(u))/angleLsbRad);
      const dy=Math.round((Math.atan(y)-Math.atan(v))/angleLsbRad);
      const label="节点 "+i+" · ";
      if(!converged || ![dx,dy].every(Number.isFinite)) throw Error(label+"反演不收敛");
      if([dx,dy].some(n=>n< -32768 || n>32767)) throw Error(label+"补偿超出 int16");
      x=Math.tan(Math.atan(u)+dx*angleLsbRad);
      y=Math.tan(Math.atan(v)+dy*angleLsbRad);
      if(Math.max(Math.abs(x),Math.abs(y))>limit) throw Error(label+"补偿后超过 22° 驱动范围");
      const row=basis(x,y);
      const back=zRef*Math.hypot(x+dot(a,row)-u,y+dot(b,row)-v);
      if(!(back<=0.001)) throw Error(label+"量化后回代偏差超过 0.001 mm");
      maxBack=Math.max(maxBack,back);
      peak=Math.max(peak,Math.hypot(dx,dy));
      data.setInt16(i*4,dx,true);
      data.setInt16(i*4+2,dy,true);
    }
    return {bytes,report:{zRef,angleLsbRad,samples,columns:header,basis:["1","u","v","u²","v²","uv"],
      a,b,residualMm:residual,maxBackMm:maxBack,peakUrad:peak}};
  }
  function inspect(csv) {
    const rows=parse(csv,checkHeader);
    const errors=rows.map((row)=>{
      const [,x,y,mx,my]=row,dx=mx-x,dy=my-y;
      const error=Math.hypot(dx,dy);
      row.push(dx,dy,error);
      return error;
    });
    const {max,rms}=stats(errors);
    return {count:rows.length,max,rms,worst:rows[errors.indexOf(max)][0],
      csv:[checkHeader+",dx,dy,error_mm",...rows.map(row=>row.join(","))].join("\r\n")};
  }
  return {template,checkHeader,generate,inspect};
})();
if(typeof module!=="undefined") module.exports=Survey;
