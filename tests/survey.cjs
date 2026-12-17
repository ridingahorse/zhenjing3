"use strict";
const assert=require("node:assert/strict");
const Survey=require("../host/survey.js");
const Grid=require("../host/calibration.js");
const {info}=require("../host/protocol.js");
const rows=Survey.template().split("\r\n");
assert.equal(rows.length,50);
function measurements(feedback,measure) {
  return Survey.template(feedback).split("\r\n").map((line,i)=>{
    if(!i) return line;
    const [id,x,y]=line.split(",").map(Number);
    return [id,x,y,...measure(x,y)].join(",");
  });
}
const samples=measurements(false,(x,y)=>[x*1.002+500*(y/1e6)**2,y*0.999]);
const csv=samples.join("\n");
const {bytes,report}=Survey.generate(csv);
const v=new DataView(bytes.buffer);
assert.equal(Grid.parse(bytes).bytes.length,26244);
assert(report.residualUrad.max<1e-9 && report.maxBackUrad<=1);
const aligned=measurements(true,(x,y)=>[x+120+0.002*y,y-80-0.001*x]).join("\n");
const feedback=Survey.generate(aligned);
assert(feedback.report.feedback);
const f=new DataView(feedback.bytes.buffer);
for(let i=0;i<6561;i++) {
  const x=Math.atan2(i%81-40,100)*1e6,y=Math.atan2(Math.floor(i/81)-40,100)*1e6;
  const cy=y/0.999,cx=(x-500*(cy/1e6)**2)/1.002;
  assert(Math.abs(cx-x-v.getInt16(i*4,true))<=0.500001);
  assert(Math.abs(cy-y-v.getInt16(i*4+2,true))<=0.500001);
  assert.equal(f.getInt16(i*4,true),Math.round(120+0.002*y)||0);
  assert.equal(f.getInt16(i*4+2,true),Math.round(-80-0.001*x)||0);
}
assert.throws(()=>Survey.generate(csv.replace("cmd_x_urad","cmd_x")),/表头/);
assert.throws(()=>Survey.generate(measurements(true,(x,y)=>[x+4000,y]).join("\n")),/22°/);
assert.throws(()=>Survey.generate(measurements(true,(x,y)=>[0,y]).join("\n")),/int16/);
assert.throws(()=>Survey.generate(Survey.template()),/空白/);
assert.throws(()=>Survey.generate(samples.slice(0,-1).join("\n")),/49/);
assert.throws(()=>Survey.generate(csv.replace(samples[2],"2"+samples[1].slice(1))),/重复/);
assert.throws(()=>Survey.generate(csv.replace(samples[2],"1"+samples[2].slice(1))),/重复/);
assert.throws(()=>Survey.generate(samples.map((s,i)=>i?s.split(",").slice(0,3).concat([0,0]).join(","):s).join("\n")),/不收敛/);
const check=Survey.inspect(Survey.checkHeader+"\n1,0,0,0.03,0.04\n2,0,0,0,0.12");
assert.equal(check.max,0.12);
assert.equal(check.worst,2);
assert.match(check.csv,/dx_urad,dy_urad,error_urad/);
assert.throws(()=>info(Uint8Array.from([1,2,0,0,0,0,0,0,0,0,1,1])));
console.log("PASS 6561 inverse corrections, sign, order, malformed samples, residuals and point formats");
