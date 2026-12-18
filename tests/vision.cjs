"use strict";
const assert=require("node:assert/strict");
const Film=require("../host/vision.js");
const width=840,height=600,pitch=12;
const data=new Uint8ClampedArray(4*width*height);
const image={width,height,data};
assert.throws(()=>Film.detect(image));
const dist=(t,d)=>Math.abs(t-d*Math.round(t/d));
let seed=75;
for(let y=0;y<height;y++) for(let x=0;x<width;x++) {
  const a=x-10-.024*y,b=y-6+.016*x;
  seed=(Math.imul(seed,1664525)+1013904223)>>>0;
  let value=130-50*x/width+7*(seed/2**32-.5);
  for(const t of [a,b]) {
    if(dist(t,pitch/5)<.5) value-=4;
    if(dist(t,pitch)<.72) value-=36;
  }
  if((x-290)**2+(y-120)**2<42**2) value=255;
  const k=4*(x+y*width);
  data.fill(value,k,k+3);
  data[k+3]=255;
}
for(const hint of [0,12]) {
  const {x,y,points}=Film.detect(image,hint);
  assert(Math.abs(x.step-pitch)<.15 && Math.abs(y.step-pitch)<.15);
  assert(points.length>2900);
  const good=points.filter(({u,v})=>dist(u-10-.024*v,pitch)<.5 && dist(v-6+.016*u,pitch)<.5);
  assert(good.length/points.length>.98);
}
assert.equal(Film.csv([{u:4,v:7,i:2,j:1}],{i:1,j:2},10,15).split("\n")[1],"1,1,5,5,14.000,22.000");
console.log("PASS tilted grid, weak 1 mm subdivisions, glare, blank rejection, CSV");
