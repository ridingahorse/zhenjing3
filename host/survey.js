"use strict";
// Firmware samples uniform slopes, but fits and corrections use angles.
const Survey=(()=>{
  const angle=slope=>Math.atan(slope)*1e6;
  const axis=[-0.4,-0.3,-0.15,0,0.15,0.3,0.4].map(v=>Number(angle(v).toFixed(6)));
  const header="id,cmd_x_urad,cmd_y_urad,measured_x_urad,measured_y_urad";
  const feedbackHeader="id,target_x_urad,target_y_urad,aligned_cmd_x_urad,aligned_cmd_y_urad";
  const checkHeader="id,target_x_urad,target_y_urad,measured_x_urad,measured_y_urad";
  const limit=22*Math.PI/180*1e6;
  function template(feedback=false) {
    const rows=[feedback?feedbackHeader:header];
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
  function basis(x,y) {
    const u=x/1e6,v=y/1e6;
    return [1,u,v,u*u,v*v,u*v];
  }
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
    const feedback=csv.trim().split(/\r?\n/,1)[0].replace(/\s/g,"").toLowerCase()===feedbackHeader;
    const columns=feedback?feedbackHeader:header;
    const samples=parse(csv,columns);
    if(samples.length!==49) throw Error("需要完整的 49 个采样点");
    const seen=new Set();
    for(const [id,x,y,mx,my] of samples) {
      if(!axis.includes(x) || !axis.includes(y) || seen.has(x+","+y))
        throw Error("点 "+id+" 的角度重复或不在模板网格上，请保留模板角度列");
      if(feedback && Math.max(Math.abs(mx),Math.abs(my))>limit)
        throw Error("点 "+id+" 的重合指令角超过 22°");
      seen.add(x+","+y);
    }
    const rows=samples.map(([,x,y])=>basis(x,y));
    const errors=[1,2].map(i=>samples.map(s=>s[i+2]-s[i]));
    const [a,b]=leastSquares(rows,errors);
    const residualUrad=stats(rows.map((row,i)=>Math.hypot(dot(a,row)-errors[0][i],dot(b,row)-errors[1][i])));
    const bytes=new Uint8Array(81*81*4), data=new DataView(bytes.buffer);
    let maxBackUrad=0,peakUrad=0;
    for(let i=0;i<81*81;i++) {
      const tx=angle((i%81-40)/100),ty=angle((Math.floor(i/81)-40)/100);
      const label="节点 "+i+" · ";
      // Feedback already supplies the inverse. Only raw observations need inversion.
      let row=basis(tx,ty),dx=dot(a,row),dy=dot(b,row);
      if(!feedback) {
        let converged=false;
        for(let n=0;n<40;n++) {
          row=basis(tx+dx,ty+dy);
          const nx=-dot(a,row),ny=-dot(b,row);
          const step=Math.max(Math.abs(nx-dx),Math.abs(ny-dy));
          dx=nx;dy=ny;
          if(step<1e-6) { converged=true; break; }
        }
        if(!converged) throw Error(label+"角度反演不收敛");
      }
      const ix=Math.round(dx),iy=Math.round(dy);
      if([ix,iy].some(n=>!Number.isFinite(n)||n< -32768||n>32767)) throw Error(label+"补偿超出 int16");
      if(Math.max(Math.abs(tx+ix),Math.abs(ty+iy))>limit) throw Error(label+"补偿后超过 22° 驱动范围");
      row=basis(tx+ix,ty+iy);
      const back=feedback?Math.hypot(ix-dx,iy-dy):Math.hypot(ix+dot(a,row),iy+dot(b,row));
      if(!(back<=1)) throw Error(label+"量化后角度偏差超过 1 µrad");
      maxBackUrad=Math.max(maxBackUrad,back);
      peakUrad=Math.max(peakUrad,Math.hypot(ix,iy));
      data.setInt16(i*4,ix,true);
      data.setInt16(i*4+2,iy,true);
    }
    return {bytes,report:{feedback,columns,samples,basis:["1","tx_rad","ty_rad","tx_rad²","ty_rad²","tx_rad*ty_rad"],
      outputUnit:"µrad",a,b,residualUrad,maxBackUrad,peakUrad}};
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
      csv:[checkHeader+",dx_urad,dy_urad,error_urad",...rows.map(row=>row.join(","))].join("\r\n")};
  }
  return {template,checkHeader,generate,inspect};
})();
if(typeof module!=="undefined") module.exports=Survey;
