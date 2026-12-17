"use strict";
const hex = bytes => Array.from(bytes, b => b.toString(16).padStart(2, "0")).join(" ").toUpperCase();
const code = id => "0x" + hex([id]);

function parseHex(text) {
  const s = text.replace(/\s/g, "");
  if (!/^([0-9a-f]{2}){0,64}$/i.test(s)) throw Error("请填写完整的十六进制字节，最多 64 字节");
  return Uint8Array.from(s.match(/../g) || [], b => parseInt(b, 16));
}

function crc8(bytes) {
  let c = 0;
  for (const b of bytes) {
    c ^= b;
    for (let i = 0; i < 8; i++) c = ((c << 1) ^ (c & 128 ? 7 : 0)) & 255;
  }
  return c;
}

function pack(id, body, crc) {
  if (body.length > 64) throw Error("载荷过长");
  const data = [id, body.length, ...body];
  if (crc) data.push(crc8(data));
  return Uint8Array.of(0x55, ...data, 0xaa);
}

class Decoder {
  constructor(crc) { this.crc = crc; this.buf = []; }
  push(bytes) {
    this.buf.push(...bytes);
    const packets = [];
    while (this.buf.length) {
      if (this.buf[0] !== 0x55) { this.buf.shift(); continue; }
      if (this.buf.length < 3) break;
      const n = this.buf[2], size = 4 + n + Number(this.crc);
      if (n > 64) { this.buf.shift(); continue; }
      if (this.buf.length < size) break;
      if (this.buf[size - 1] !== 0xaa ||
          (this.crc && crc8(this.buf.slice(1, n + 3)) !== this.buf[n + 3])) {
        this.buf.shift();
        continue;
      }
      const raw = Uint8Array.from(this.buf.splice(0, size));
      packets.push({id: raw[1], body: raw.slice(3, n + 3), raw});
    }
    return packets;
  }
}

// 0x13 / 0x14 复用网格命令的 CRC32，小端 float32。
const packetCrc32 = typeof module !== "undefined" ? require("./calibration.js").crc : Grid.crc;

const pramIds=[0x0001,0x0002,0x0003,0x0301,0x0302,0x0303,0x0305];

function pramBatch(ids,values) {
  const write=values!==undefined, stride=write?6:2;
  if(!ids.length || ids.length>9 || new Set(ids).size!==ids.length ||
     ids.some(id=>!Number.isInteger(id) || id<0 || id>65535)) throw Error("需提供 1 至 9 个不同的参数 ID");
  if(write && (values.length!==ids.length || values.some(x=>!Number.isFinite(Math.fround(x)))))
    throw Error("参数数量或数值无效");
  const bytes=new Uint8Array(6+stride*ids.length), v=new DataView(bytes.buffer);
  bytes.set([2,ids.length]);
  ids.forEach((id,i)=>{
    v.setUint16(2+stride*i,id,true);
    if(write) v.setFloat32(4+stride*i,values[i],true);
  });
  v.setUint32(bytes.length-4,packetCrc32(bytes.subarray(0,-4)),true);
  return bytes;
}

function readBatch(bytes,request,write) {
  if(bytes.length===1) throw pramError(bytes[0]);
  const n=request[1], stride=write?6:2;
  const input=new DataView(request.buffer,request.byteOffset,request.byteLength);
  const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  if(request[0]!==2 || !n || n>9 || request.length!==6+stride*n ||
     bytes.length!==6+n*6 || bytes[0]!==2 || bytes[1]>2 ||
     packetCrc32(bytes.subarray(0,-4))!==v.getUint32(bytes.length-4,true))
    throw Error("参数应答格式或 CRC32 错误");
  const values=new Map();
  for(let i=0;i<n;i++) {
    const id=v.getUint16(2+i*6,true), value=v.getFloat32(4+i*6,true);
    if(id!==input.getUint16(2+i*stride,true) || values.has(id) || !Number.isFinite(value))
      throw Error("参数 ID 或数值与请求不匹配");
    if(write && (bytes[1]!==1 || value!==input.getFloat32(4+i*6,true)))
      throw Error("写入值与回读不一致");
    values.set(id,value);
  }
  return {values,source:bytes[1]};
}

function pramError(status) {
  return Error(({2:"参数长度错误",6:"参数 CRC32 错误",7:"版本或数值无效",
    8:"运动通道忙，请停止轨迹后重试",9:"FlashDB 读写失败",10:"参数 ID 未注册",
    11:"参数只读",12:"参数 ID 重复"})[status] || "参数命令失败");
}

function validatePram(cx,cy,half) {
  if (![cx,cy,half].every(Number.isFinite)) throw Error("请填写全部三个参数");
  if ([cx,cy].some(n=>n < -655.36 || n > 1310.70)) throw Error("场中心超出坐标范围");
  if (half<0 || Math.fround(half)>=400) throw Error("工作半幅应大于等于 0 且小于 400 mm");
}

function decodeParams(vals,pramSource) {
  const [cx,cy,workHalf,zRef,angle,step,angleLsb]=vals;
  if (vals.length!==7 || !vals.every(Number.isFinite) || zRef<=0 || angle<=0 || angle>=90 || step<=0 ||
      angleLsb<=0 || workHalf<0 || workHalf>=40*step) throw Error("设备参数无效");
  return {cx,cy,workHalf,zRef,angle,step,angleLsb,pramSource};
}

function planeLimit(device) {
  const zRef=device.zRef ?? 1000;
  if (device.workHalf) return device.workHalf/zRef;
  return device.grid ? 40*(device.step ?? 10)/zRef : Math.tan((device.angle ?? 22)*Math.PI/180);
}

function anglePayload(x,y,device) {
  let limit=(device.angle ?? 22)*Math.PI/180;
  if(device.workHalf>0) limit=Math.min(limit,Math.atan(device.workHalf/device.zRef));
  const max=Math.floor(limit*1e6);
  if(!Number.isFinite(max) || ![x,y].every(n=>Number.isInteger(n) && Math.abs(n)<=max))
    throw Error("两轴请填 ±"+max+" µrad 以内的整数");
  const v=new DataView(new ArrayBuffer(8));
  v.setInt32(0,x,true);
  v.setInt32(4,y,true);
  return new Uint8Array(v.buffer);
}

function pointPayload(id, xyz, device) {
  if(id!==2 && id!==0xf1) throw Error("命令不支持视平面坐标");
  const [x, y, z] = xyz;
  if (!xyz.every(Number.isFinite) || z <= 0) throw Error("请填写有效坐标，Z 必须大于零");
  const units = [x * 50, y * 50, z * 10];
  if (units.some(n => Math.abs(n - Math.round(n)) > 1e-7)) throw Error("X / Y 步距 0.02 mm，Z 步距 0.1 mm");
  const [lo, hi] = [-32768, 32767];
  if (units[2] > 65535 || units.slice(0, 2).some(n => n < lo || n > hi))
    throw Error("XY 要求 −655.36 至 655.34，Z ≤ 6553.5");
  const limit = planeLimit(device);
  if (Math.max(Math.abs(x - device.cx), Math.abs(y - device.cy)) > limit * z + 1e-9)
    throw Error("目标超出当前靶距允许的几何范围");
  const view = new DataView(new ArrayBuffer(6));
  units.forEach((n, i) => view.setUint16(i * 2, Math.round(n), true));
  return new Uint8Array(view.buffer);
}

function info(body) {
  if (body.length < 11 || body[0] !== 1 || !body.slice(10).includes(1) ||
      new Set(body.slice(10)).size!==body.length-10) throw Error("无法识别设备信息");
  const v = new DataView(body.buffer, body.byteOffset, body.byteLength);
  const cx = v.getFloat32(2, true), cy = v.getFloat32(6, true);
  if (![cx, cy].every(Number.isFinite)) throw Error("场中心数据无效");
  return {cx, cy, angleGrid: !!(body[1] & 4), grid: !!(body[1] & 1), ready: !!(body[1] & 2), ids: [...body.slice(10)].filter(id=>id!==0x11 && id!==0x12 && id!==0xf0)};
}

const commands = {
  0: {name: "通信回显", kind: "hex", hint: "输入十六进制载荷，返回内容应与发送内容一致。"},
  1: {name: "设备信息", kind: "query", hint: "读取场中心、校正表状态、输出状态和已注册命令。"},
  2: {name: "位置字试算", kind: "point", hint: "由控制卡计算 WX、WY，不入点队列，不驱动振镜。"},
  16: {name: "网格校正表更新", kind: "grid", hint: "请使用侧栏「校正表更新」导入文件、传输和续传。"},
  19: {name:"按 ID 读取参数",kind:"query",hint:"读取当前上位机使用的七个参数，按 ID 校验回包。"},
  20: {name:"按 ID 写入参数",kind:"pram",hint:"停机、禁光后操作。只提交有修改的字段，写入后自动重新同步。"},
  241: {name: "有符号目标点", kind: "point", hint: "支持四象限坐标。应答仅确认点已入队。"},
  242: {name:"角度直控",kind:"angle",hint:"仅用于标定。直接发送两轴绝对指令角，跳过场中心、几何换算和校正表。会移动振镜，断开串口仍保持输出。"}
};
if (typeof module !== "undefined") module.exports = {hex, parseHex, crc8, pack, Decoder, pointPayload, anglePayload, info, commands, planeLimit, pramIds, pramBatch, readBatch, decodeParams};
