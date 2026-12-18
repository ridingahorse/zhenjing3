"""Serve the local console and capture one frame per explicit request from MVS."""
import argparse
import ctypes as ct
import os
import sys
from contextlib import ExitStack
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Lock

ROOT = Path(__file__).resolve().parent
CAMERA = Lock()


def capture(serial):
    sdk = Path(os.getenv("MVCAM_COMMON_RUNENV", r"C:\Program Files (x86)\MVS\Development"))
    imports = str(sdk / "Samples/Python/MvImport")
    if imports not in sys.path:
        sys.path.insert(0, imports)
    import MvCameraControl_class as mv
    import cv2
    import numpy as np

    def check(code, operation):
        if code:
            raise RuntimeError(f"{operation}失败 (0x{code & 0xffffffff:08X})")

    camera = mv.MvCamera()
    with ExitStack() as cleanup:
        check(camera.MV_CC_Initialize(), "初始化 MVS")
        cleanup.callback(camera.MV_CC_Finalize)
        devices = mv.MV_CC_DEVICE_INFO_LIST()
        check(camera.MV_CC_EnumDevices(mv.MV_GIGE_DEVICE, devices), "枚举 GigE")
        for i in range(devices.nDeviceNum):
            device = devices.pDeviceInfo[i].contents
            sn = bytes(device.SpecialInfo.stGigEInfo.chSerialNumber).split(b"\0")[0]
            if sn == serial.encode("ascii"):
                break
        else:
            raise RuntimeError(f"未找到 GigE 相机 {serial}，请检查连接或导入 MVS 原图")
        check(camera.MV_CC_CreateHandle(device), "创建相机句柄")
        cleanup.callback(camera.MV_CC_DestroyHandle)
        check(camera.MV_CC_OpenDevice(mv.MV_ACCESS_Exclusive, 0), "打开相机，请先释放 MVS 客户端占用")
        cleanup.callback(camera.MV_CC_CloseDevice)
        check(camera.MV_CC_StartGrabbing(), "启动采集")
        cleanup.callback(camera.MV_CC_StopGrabbing)
        frame = mv.MV_FRAME_OUT()
        check(camera.MV_CC_GetImageBuffer(frame, 2500), "等待图像，请检查连续采集设置")
        cleanup.callback(camera.MV_CC_FreeImageBuffer, frame)
        info = frame.stFrameInfo
        if info.nLostPacket:
            raise RuntimeError("图像丢包，请检查网卡后重试")
        pixels = np.empty((info.nHeight, info.nWidth, 3), np.uint8)
        conv = mv.MV_CC_PIXEL_CONVERT_PARAM_EX()
        conv.nWidth, conv.nHeight = info.nWidth, info.nHeight
        conv.pSrcData, conv.nSrcDataLen = frame.pBufAddr, info.nFrameLen
        conv.enSrcPixelType = info.enPixelType
        conv.enDstPixelType = mv.PixelType_Gvsp_BGR8_Packed
        conv.pDstBuffer = pixels.ctypes.data_as(ct.POINTER(ct.c_ubyte))
        conv.nDstBufferSize = pixels.nbytes
        check(camera.MV_CC_ConvertPixelTypeEx(conv), "转换像素格式")
        if conv.nDstLen != pixels.nbytes:
            raise RuntimeError("图像长度异常")
        ok, png = cv2.imencode(".png", pixels)
        if not ok:
            raise RuntimeError("PNG 编码失败")
        return png.tobytes()


class Console(BaseHTTPRequestHandler):
    def respond(self, data, mime, status=200):
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        name = "index.html" if self.path == "/" else self.path[1:]
        path = ROOT / name
        mime = {".html": "text/html", ".js": "text/javascript", ".css": "text/css"}
        if path.name != name or path.suffix not in mime or not path.is_file():
            return self.send_error(404)
        self.respond(path.read_bytes(), mime[path.suffix] + "; charset=utf-8")

    def do_POST(self):
        host = f"127.0.0.1:{self.server.server_port}"
        if (self.path != "/capture" or self.headers.get("Host") != host or
                self.headers.get("Origin") != "http://" + host or
                self.headers.get("X-Vision") != "single"):
            return self.send_error(403)
        if not CAMERA.acquire(blocking=False):
            return self.respond("相机正在取图".encode(), "text/plain; charset=utf-8", 503)
        try:
            png = capture(self.server.serial)
        except Exception as exc:
            return self.respond(str(exc).encode(), "text/plain; charset=utf-8", 503)
        finally:
            CAMERA.release()
        self.respond(png, "image/png")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--serial", default="DB2571280")
    parser.add_argument("--port", default=8765, type=int)
    parser.add_argument("--save", type=Path, help="Capture one PNG and exit")
    args = parser.parse_args()
    if args.save:
        data = capture(args.serial)
        with args.save.open("xb") as f:
            f.write(data)
    else:
        with ThreadingHTTPServer(("127.0.0.1", args.port), Console) as server:
            server.serial = args.serial
            print(f"http://127.0.0.1:{server.server_port}  GigE {args.serial}", flush=True)
            server.serve_forever()
