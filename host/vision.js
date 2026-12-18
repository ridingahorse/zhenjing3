"use strict";
// Axis-aligned dark film lines. Work only in original pixels, never the CSS preview.
const FilmGrid=(()=>{
  const median=a=>a.sort((x,y)=>x-y)[a.length>>1];
  const clamp=(v,m)=>Math.max(-m,Math.min(v,m));

  // Short strips preserve the signal of tilted lines. Clip local contrast so
  // reflections and the film boundary cannot dominate the pitch estimate.
  function profiles(gray,w,h,vertical) {
    const n=vertical?w:h, length=vertical?h:w;
    const count=Math.max(6,Math.ceil(length/40)), strips=[];
    for(let k=0;k<count;k++) {
      const a=Math.floor(k*length/count), b=Math.floor((k+1)*length/count);
      const p=new Float32Array(n), d=vertical?1:w;
      for(let j=a;j<b;j++) {
        let t=vertical?j*w:j;
        for(let i=3;i<n-3;i++) {
          const q=t+i*d;
          if(gray[q]<244) p[i]+=clamp((gray[q-3*d]+gray[q+3*d])/2-gray[q],24);
        }
      }
      const s=new Float32Array(n);
      for(let i=4;i<n-4;i++) s[i]=(p[i-1]+2*p[i]+p[i+1])/(4*(b-a));
      strips.push({at:(a+b-1)/2,s});
    }
    return strips;
  }

  function period(strips,hint) {
    const n=strips[0].s.length;
    const min=hint?Math.max(5,Math.floor(hint*.84)):6;
    const max=Math.min(Math.floor(n/5),hint?Math.ceil(hint*1.16):64);
    const r=[];
    for(let lag=min-1;lag<=max+1;lag++) {
      let sum=0,energy=0;
      for(const {s} of strips) {
        for(let i=4;i<n-4-lag;i+=2) {
          const a=s[i],b=s[i+lag];
          sum+=a*b;
          energy+=a*a+b*b;
        }
      }
      r[lag]=2*sum/(energy||1);
    }
    const peaks=[];
    for(let i=min;i<=max;i++) {
      if(r[i]>0.12 && r[i]>r[i-1] && r[i]>=r[i+1])
        peaks.push({lag:i+0.5*(r[i-1]-r[i+1])/(r[i-1]+r[i+1]-2*r[i]),score:r[i]});
    }
    if(!peaks.length) throw Error("没有找到稳定周期，请框选清晰网格或填写大格像素间距");
    const best=Math.max(...peaks.map(p=>p.score));
    return peaks.find(p=>p.score>=best*.78).lag;
  }

  function peaks(s,pitch) {
    const points=[];
    for(let i=5;i<s.length-5;i++) {
      if(s[i]<.45 || s[i]<=s[i-1] || s[i]<s[i+1]) continue;
      const x=i+.5*(s[i-1]-s[i+1])/(s[i-1]+s[i+1]-2*s[i]);
      const prev=points.at(-1);
      if(prev && x-prev.x<pitch*.62) {
        if(s[i]<=prev.strength) continue;
        points.pop();
      }
      points.push({x,strength:s[i]});
    }
    return points.filter(({x},i)=>[points[i-1],points[i+1]].some(q=>
      q && Math.abs(Math.abs(q.x-x)-pitch)<pitch*.24));
  }

  function fit(samples) {
    let x=0,y=0,xx=0,xy=0;
    for(const [t,v] of samples) {x+=t;y+=v;xx+=t*t;xy+=t*v;}
    const n=samples.length, m=(n*xy-x*y)/(n*xx-x*x);
    return {m,b:(y-m*x)/n};
  }

  function axis(strips,hint) {
    const pitch=period(strips,hint);
    for(const strip of strips) strip.peaks=peaks(strip.s,pitch);
    // Exclude blank backing outside the film before scoring line support.
    const threshold=Math.max(5,Math.max(...strips.map(s=>s.peaks.length))*.38);
    const lag=Math.round(pitch);
    const active=strips.filter(({peaks,s})=>{
      if(peaks.length<threshold) return false;
      let corr=0,power=0;
      for(let i=0;i<s.length-lag;i++) {
        corr+=s[i]*s[i+lag];
        power+=s[i]*s[i];
      }
      return corr>power*.24;
    });
    if(active.length<5) throw Error("有效网格区域太小，请框选菲林内部");
    strips=strips.slice(strips.indexOf(active[0]),strips.indexOf(active.at(-1))+1);
    const count=strips.length;
    const center=strips[count>>1].at;
    const lines=[];
    for(const start of [count>>1,count>>2,Math.floor(3*count/4)]) {
      for(const seed of strips[start].peaks) {
        const samples=[[strips[start].at,seed.x]];
        for(const dir of [-1,1]) {
          let last=seed.x,t=strips[start].at,m=0;
          for(let k=start+dir;k>=0 && k<count;k+=dir) {
            const strip=strips[k],dt=strip.at-t;
            if(Math.abs(dt)>180) break;
            const expected=last+m*dt;
            let hit,dist=pitch*.39;
            for(const q of strip.peaks) {
              if(q.x>expected+dist) break;
              if(Math.abs(q.x-expected)<dist) {hit=q.x;dist=Math.abs(q.x-expected);}
            }
            if(hit===undefined) continue;
            m=.5*m+.5*(hit-last)/dt;
            t=strip.at; last=hit;
            samples.push([t,last]);
          }
        }
        if(samples.length<count*.48) continue;
        const initial=fit(samples);
        const good=samples.filter(([t,x])=>Math.abs(x-initial.m*t-initial.b)<pitch*.23);
        if(good.length<Math.max(5,count*.48)) continue;
        const line=fit(good);
        if(Math.abs(line.m)>.12) continue;
        line.at=line.m*center+line.b;
        line.support=good.length;
        const idx=lines.findIndex(l=>Math.abs(l.at-line.at)<pitch*.55);
        if(idx<0) lines.push(line);
        else if(line.support>lines[idx].support) lines[idx]=line;
      }
    }
    lines.sort((a,b)=>a.at-b.at);
    // A border or scale mark may line up on a few strips outside the film.
    const solid=median(lines.map(l=>l.support))*.8;
    while(lines.length && lines[0].support<solid) lines.shift();
    while(lines.length && lines.at(-1).support<solid) lines.pop();
    const gaps=lines.slice(1).map((l,i)=>l.at-lines[i].at);
    const regular=gaps.filter(g=>Math.abs(g-pitch)<pitch*.22);
    if(regular.length<4 || regular.length<gaps.length*.65)
      throw Error("连续大格不足，请缩小选区、调整曝光或指定大格像素间距");
    const step=median(regular);
    let index=0;
    for(let i=0;i<lines.length;i++) {
      if(i) index+=Math.max(1,Math.round(gaps[i-1]/step));
      lines[i].index=index;
    }
    return {lines,step,missing:index+1-lines.length};
  }

  function detect({data,width:w,height:h},hint=0) {
    if(Math.min(w,h)<100 || !Number.isFinite(hint) || (hint!==0 && hint<6) || hint>128)
      throw Error("选区至少 100 × 100 px，间距提示为 0 或 6～128 px");
    const gray=new Uint8Array(w*h);
    for(let i=0;i<gray.length;i++)
      gray[i]=(data[4*i]+2*data[4*i+1]+data[4*i+2])>>2;
    const x=axis(profiles(gray,w,h,true),hint);
    const y=axis(profiles(gray,w,h,false),hint);
    if(Math.abs(x.step/y.step-1)>.18) throw Error("横纵周期不一致，请检查选区和间距");
    const points=[];
    for(const row of y.lines) for(const col of x.lines) {
      const u=(col.b+col.m*row.b)/(1-col.m*row.m),v=row.b+row.m*u;
      if(u>=0 && v>=0 && u<w && v<h) points.push({u,v,i:col.index,j:row.index});
    }
    if(!points.length) throw Error("选区内没有交点");
    return {x,y,points};
  }
  function csv(points,origin,left,top) {
    return ["col,row,x_mm,y_mm,u_px,v_px",...points.map(p=>{
      const x=p.i-origin.i,y=origin.j-p.j;
      return [x,y,5*x,5*y,(left+p.u).toFixed(3),(top+p.v).toFixed(3)].join(",");
    })].join("\r\n");
  }
  return {detect,csv};
})();
if(typeof module!=="undefined") module.exports=FilmGrid;
