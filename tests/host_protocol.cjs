const assert = require("node:assert/strict");
const {parseHex, hex, pack, pointPayload, Decoder, info, crc8,
       params, paramPayload, fieldLimit, PARAM_DEFAULTS} = require("../host/protocol.js");
const d = info(parseHex("01 00 00 00 00 00 00 00 00 00 00 01 02 F0 F1"));
assert.deepEqual(d.ids,[0,1,2,240,241]);
assert.equal(hex(pointPayload(241,[-240,0,800],d)), "20 D1 00 00 40 1F");
assert.equal(hex(pointPayload(240,[240,0,800],d)), "E0 2E 00 00 40 1F");
assert.throws(()=>pointPayload(240,[-1,0,800],d));
assert.throws(()=>pointPayload(241,[0,0,0],d));
assert.throws(()=>pointPayload(241,[405,0,1000],d));
assert.throws(()=>pointPayload(241,[0,.01,1000],d));
assert.throws(()=>parseHex("A0 B"));
assert.equal(crc8(Buffer.from("123456789")), 0xf4);
assert.deepEqual(params(Uint8Array.of(0xf4,1,0xfa,0,0xdc,5,0xbc,2,0xb8,0x0b)),
  {centerX:500,centerY:250,t1:1500,t2:700,thetaMax:3000});
assert.equal(hex(paramPayload(3,1000)), "03 E8 03");
assert.equal(hex(paramPayload(5,65535)), "05 FF FF");
assert.throws(()=>paramPayload(0,1));
assert.throws(()=>paramPayload(6,1));
assert.throws(()=>paramPayload(1,65536));
assert.throws(()=>params(new Uint8Array(9)));
assert.equal(fieldLimit({...d,...PARAM_DEFAULTS}), Math.tan(22*Math.PI/180));
assert.ok(Math.abs(fieldLimit({...d,thetaMax:3000})-Math.tan(30*Math.PI/180))<1e-12);
assert.ok(Math.abs(fieldLimit({...d,grid:true,thetaMax:3000})-0.4)<1e-12);
assert.ok(Math.abs(fieldLimit({...d,grid:true,thetaMax:1000})-Math.tan(10*Math.PI/180))<1e-12);
assert.equal(pointPayload(241,[405,0,1000],{...d,thetaMax:3000}).length,6);
for(const crc of [false,true]){
  const decoder = new Decoder(crc);
  const frame = pack(0,[85,170,255],crc);
  const bad = pack(0,[1],crc);
  bad[4] ^= 1; // CRC byte when enabled, otherwise the tail
  assert.equal(decoder.push([0,1,...bad,...frame.slice(0,3)]).length,0);
  const packets = decoder.push([...frame.slice(3),...pack(241,[],crc)]);
  assert.deepEqual(packets.map(p=>[p.id,hex(p.body)]),[[0,"55 AA FF"],[241,""]]);
}
console.log("PASS protocol, coordinate limits, CRC and frame recovery");
