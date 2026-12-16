"use strict";
const assert=require("node:assert/strict");
const Survey=require("../host/survey.js");
const Grid=require("../host/calibration.js");
const {motionId,info}=require("../host/protocol.js");
const rows=Survey.template().split("\r\n");
assert.equal(rows.length,50);
const samples=rows.map((line,i)=>{
  if(!i) return line;
  const [id,x,y]=line.split(",").map(Number);
  // E_x=0.002u+0.0005v² and E_y=-0.001v. Independent closed-form inverse.
  return [id,x,y,x*1.002+0.5*(y/1000)**2,y*0.999].join(",");
});
const csv=samples.join("\n");
const {bytes,report}=Survey.generate(csv);
const v=new DataView(bytes.buffer);
assert.equal(Grid.parse(bytes).bytes.length,26244);
assert(report.residualMm.max<1e-9 && report.maxBackMm<=0.001);
for(let i=0;i<6561;i++) {
  const x=(i%81-40)*10,y=(Math.floor(i/81)-40)*10;
  const cy=y/0.999,cx=(x-0.5*(cy/1000)**2)/1.002;
  assert(Math.abs((Math.atan2(cx,1000)-Math.atan2(x,1000))*1e6-v.getInt16(i*4,true))<=0.500001);
  assert(Math.abs((Math.atan2(cy,1000)-Math.atan2(y,1000))*1e6-v.getInt16(i*4+2,true))<=0.500001);
}
assert.throws(()=>Survey.generate(Survey.template()),/空白/);
assert.throws(()=>Survey.generate(samples.slice(0,-1).join("\n")),/49/);
assert.throws(()=>Survey.generate(csv.replace("2,-300,-400","2,-400,-400")),/重复/);
assert.throws(()=>Survey.generate(csv.replace("2,-300,-400","1,-300,-400")),/重复/);
assert.throws(()=>Survey.generate(samples.map((s,i)=>i?s.split(",").slice(0,3).concat([0,0]).join(","):s).join("\n")),/不收敛/);
const check=Survey.inspect(Survey.checkHeader+"\n1,0,0,0.03,0.04\n2,0,0,0,0.12");
assert.equal(check.max,0.12);
assert.equal(check.worst,2);
assert.equal(motionId({ids:[240,241]},[700,0]),240);
assert.equal(motionId({ids:[240,241]},[-12,0]),241);
assert.equal(motionId({ids:[241]},[700,0]),241);
assert.throws(()=>info(Uint8Array.from([1,2,0,0,0,0,0,0,0,0,1,1])));
console.log("PASS 6561 inverse corrections, sign, order, malformed samples, residuals and point formats");
