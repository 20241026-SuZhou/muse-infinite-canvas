import json
import math
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import uuid
import zipfile
from fractions import Fraction
from upscale import upscale_video
from tools_setup import ffmpeg_path
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import quote, unquote, urlsplit

ROOT = Path(__file__).resolve().parent
CACHE = ROOT / ".runtime" / "jobs"
CACHE.mkdir(parents=True, exist_ok=True)
OUTPUT = ROOT / "outputs"
PORT = int(os.environ.get("CANVAS_PORT", "8761"))
BASE = f"http://127.0.0.1:{PORT}"
JOBS = {}
RUN = threading.Lock()
STATIC = {"/": ("index.html", "text/html; charset=utf-8"),
          "/index.html": ("index.html", "text/html; charset=utf-8"),
          "/studio.js": ("studio.js", "text/javascript; charset=utf-8"),
          "/studio.css": ("studio.css", "text/css; charset=utf-8")}

def call(args):
    p = subprocess.run([str(x) for x in args], capture_output=True, encoding="utf-8", errors="replace")
    if p.returncode:
        raise ValueError((p.stderr or p.stdout or "处理失败").strip()[-1300:])
    return p.stdout

def ff(*args):
    return call([ffmpeg_path("ffmpeg"), "-hide_banner", "-loglevel", "error", "-nostdin", *args])

def probe(path, count=False):
    result = json.loads(call([ffmpeg_path("ffprobe"), "-v", "error", *(["-count_frames"] if count else []),
                              "-show_streams", "-show_format", "-of", "json", path]))
    streams = result["streams"]
    video = next((s for s in streams if s["codec_type"] == "video"), None)
    if not video:
        raise ValueError("文件没有视频流。")
    duration = float(video.get("duration", result["format"].get("duration", 0)))
    if not math.isfinite(duration) or duration <= 0:
        raise ValueError("无法读取视频时长。")
    return video, duration, any(s["codec_type"] == "audio" for s in streams)

def source(key):
    if not isinstance(key, str) or not re.fullmatch(r"[a-f0-9]{32}", key):
        raise ValueError("请上传有效的本地素材。")
    p = CACHE / key
    if not p.is_file():
        raise ValueError("素材已失效，请重新从画布提交。")
    return p

def words(value, fallback="", limit=420):
    return str(value or fallback).strip()[:limit]

def muse(data, scratch, job):
    ref = source(data["reference"])
    face = source(data["face"])
    info, duration, audio = probe(ref)
    if duration > 180:
        raise ValueError("Muse 交接请先选取 3 分钟以内的参考段。")
    rate = Fraction(info.get("avg_frame_rate") or "30/1")
    fps = min(60, max(12, round(rate))) if rate else 30
    normalized = scratch / "reference.mp4"
    ff("-i", ref, "-map", "0:v:0", "-map", "0:a:0?", "-vf", f"fps={fps},scale='min(iw,1080)':-2,setsar=1",
       "-c:v", "libx264", "-crf", "18", "-preset", "fast", "-c:a", "aac", "-b:a", "160k", normalized)
    v, _, _ = probe(normalized, count=True)
    frames = int(v.get("nb_read_frames") or v["nb_frames"])
    if frames < 1:
        raise ValueError("参考视频没有有效画面。")
    portrait = scratch / "face.jpg"
    ff("-i", face, "-frames:v", "1", "-q:v", "2", portrait)
    rows = data.get("shots", [])[:40] or [{"action": "按参考视频执行整段动作。"}]
    rows = rows[:frames]
    boundaries = [0]
    for index in range(1, len(rows)):
        proposed = round(index * frames / len(rows))
        value = rows[index].get("start")
        if isinstance(value, (int, float)) and math.isfinite(value):
            proposed = round(value * fps)
        boundaries.append(max(boundaries[-1] + 1, min(proposed, frames - len(rows) + index)))
    boundaries.append(frames)
    shots = [{"start": a, "end": b, "main": ["A"], "candidate": [],
              "anchors": sorted({a, (a+b-1)//2, b-1}),
              "action": words(row.get("action"), "沿用参考动作和拍点。"),
              "risk": "检查身份、手脚、道具和换装连续性。",
              "qc": "逐镜看人物结构、接触点、边缘和时序。"}
             for a,b,row in zip(boundaries, boundaries[1:], rows)]
    segments = []
    for a,b in zip(boundaries,boundaries[1:]):
        segments.append({"input":[a,b], "keep":[a,b],
                         "direction": words(data.get("product"), "保持已定角色与服装。", 650),
                         "join":"依照画布分镜衔接，锁定机位、来光和接触点。"})
    extra = {}
    for index, item in enumerate(data.get("assets", [])[:200], 1):
        name = f"media/canvas-{index:03d}.jpg"
        converted = scratch / f"asset-{index:03d}.jpg"
        asset = source(item["id"])
        if item.get("kind") == "video":
            name = f"media/canvas-{index:03d}.mp4"
            converted = scratch / f"asset-{index:03d}.mp4"
            # Motion identities are referenced by a silent, short preview in the handoff.
            ff("-i", asset, "-map", "0:v:0", "-an", "-t", "8", "-vf", "scale='min(iw,900)':-2",
               "-c:v", "libx264", "-preset", "fast", "-crf", "21", converted)
        else:
            ff("-i", asset, "-frames:v", "1", "-vf", "scale='min(iw,1600)':-2",
               "-q:v", "3", converted)
        extra[name] = (converted, words(item.get("label"), "参考素材", 120))
    plan = {"language":"zh", "video":normalized.name, "task":words(data.get("task"),"制作短视频"),
            "preserve":"保留锁定身份、参考动作节奏和分镜时间。按附件标注绑定商品与服装。",
            "start_note":"先读画布素材说明.md，再按各段提示词生成。\n",
            "cast":{"A":{"from":"参考镜头中的主角", "to":words(data.get("identity"),"沿用人物定稿"),"image":portrait.name}},
            "shots":shots, "segments":segments,"dialogue":[],"edges":[],
            "notes":"参考视频经 FFmpeg 按时间戳统一帧率。只使用参考画面与用户确认的音轨。",
            "test":"G01", "reason":"检查人物身份、动作与商品连贯性。"}
    target = CACHE / (job + ".zip")
    guide = "# 画布素材说明\n\n" + "\n".join(f"- {name}　{label}" for name,(_,label) in extra.items())
    guide += "\n\n## 画布分镜\n\n" + words(data.get("script"),limit=50000)
    with zipfile.ZipFile(target,"w",zipfile.ZIP_DEFLATED) as archive:
        archive.write(normalized,"reference.mp4")
        archive.write(portrait,"face.jpg")
        archive.writestr("plan.json",json.dumps(plan,ensure_ascii=False,indent=2))
        archive.writestr("画布素材说明.md",guide)
        for name,(path,_) in extra.items():
            archive.write(path,name)
    if target.stat().st_size >= 25_000_000:
        target.unlink()
        raise ValueError("交接 ZIP 超过 Muse 的 25 MB 上限。减少本次勾选的商品或镜头参考图再打包，图库图片仍会保留。")
    with zipfile.ZipFile(target) as z:
        if z.testzip() is not None:
            raise ValueError("生成包校验失败。")
    return {"url":f"/result/{target.name}","name":"Muse Swap 制作包.zip","detail":f"{frames} 帧 · {fps} fps · {len(extra)} 个附加素材"}

def output_path(label, suffix):
    clean = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "-", words(label,"短视频",75)).strip(" .")
    OUTPUT.mkdir(exist_ok=True)
    base = OUTPUT / f"{clean or '短视频'}-{suffix}.mp4"
    return base if not base.exists() else base.with_stem(base.stem+"-"+uuid.uuid4().hex[:6])

def compare(data, scratch, job):
    left,right = source(data["before"]),source(data["after"])
    _,a,audio_a = probe(left)
    _,b,audio_b = probe(right)
    shifts = [float(data.get(key,0)) for key in ("offsetBefore","offsetAfter")]
    if not all(math.isfinite(x) and x>=0 for x in shifts):
        raise ValueError("对齐偏移必须是非负秒数。")
    duration = min(a-shifts[0],b-shifts[1])
    if duration < .1:
        raise ValueError("两条试片在当前偏移下没有足够的重叠。")
    # 2160×1920 side-by-side. Preserve both clips' entire frames with padding.
    filters = ";".join(f"[{i}:v]scale=1080:1920:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=1080:1920:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,fps=30,setpts=PTS-STARTPTS[v{i}]" for i in range(2))
    filters += ";[v0][v1]hstack=inputs=2:shortest=1[out]"
    st = scratch/"comparison.mp4"
    sound = ["-map","0:a:0","-c:a","aac"] if data.get("audio")=="before" and audio_a else ["-map","1:a:0","-c:a","aac"] if data.get("audio")=="after" and audio_b else ["-an"]
    ff("-ss",shifts[0],"-i",left,"-ss",shifts[1],"-i",right,"-filter_complex",filters,
       "-map","[out]",*sound,"-t",f"{duration:.6f}","-c:v","libx264","-crf","17","-preset","fast","-pix_fmt","yuv420p","-movflags","+faststart",st)
    target = output_path(data.get("name"),"前后对比")
    shutil.move(st,target)
    return {"name":target.name,"detail":"左侧修改前，右侧修改后。","url":"/outputs/"+quote(target.name)}

def upscale(data,scratch,job):
    video = source(data["video"])
    result = scratch / "upscale.mp4"
    mode = data.get("mode","ai")
    if mode not in ("ai","lanczos"):
        raise ValueError("请选择有效的超分方式。")
    def progress(detail):
        JOBS[job] = {"state":"running","detail":detail}
    upscale_video(video,result,mode,scratch,progress)
    stream,duration,_=probe(result)
    target = output_path(data.get("name"),"4K超分" if mode=="ai" else "4K放大")
    shutil.move(result,target)
    return {"name":target.name,"url":"/outputs/"+quote(target.name),
            "detail":f"{stream['width']} × {stream['height']} · {duration:.2f} 秒"}

def work(job,kind,data):
    try:
        with RUN, tempfile.TemporaryDirectory(dir=CACHE) as temporary:
            JOBS[job] = {"state":"running"}
            result = {"muse":muse,"compare":compare,"upscale":upscale}[kind](data,Path(temporary),job)
            JOBS[job] = {"state":"done",**result}
    except Exception as error:
        JOBS[job] = {"state":"failed","detail":str(error)}

class Handler(BaseHTTPRequestHandler):
    def json(self,value,status=200):
        data=json.dumps(value,ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type","application/json; charset=utf-8")
        self.send_header("Content-Length",str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def file(self,path,kind):
        if not path.is_file():
            self.send_error(404)
            return
        start, end = 0, path.stat().st_size - 1
        total = end + 1
        byte_range = re.fullmatch(r"bytes=(\d*)-(\d*)", self.headers.get("Range", "")) if kind == "video/mp4" else None
        if byte_range:
            first, last = byte_range.groups()
            if first:
                start = int(first)
                if last:
                    end = min(end, int(last))
            elif last:
                start = max(0, total - int(last))
            if start > end:
                self.send_response(416)
                self.send_header("Content-Range", f"bytes */{total}")
                self.end_headers()
                return
        self.send_response(206 if byte_range else 200)
        self.send_header("Content-Type",kind)
        self.send_header("Content-Length",str(end - start + 1))
        if kind == "video/mp4":
            self.send_header("Accept-Ranges", "bytes")
        if byte_range:
            self.send_header("Content-Range", f"bytes {start}-{end}/{total}")
        self.end_headers()
        with path.open("rb") as f:
            f.seek(start)
            remaining = end - start + 1
            try:
                while remaining:
                    chunk = f.read(min(remaining, 1024 * 1024))
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    remaining -= len(chunk)
            except (BrokenPipeError, ConnectionResetError):
                pass

    def do_GET(self):
        path=unquote(urlsplit(self.path).path)
        if path in STATIC:
            file,kind=STATIC[path]
            self.file(ROOT/file,kind)
        elif path=="/api/status":
            self.json({"muse":True})
        elif re.fullmatch(r"/outputs/[^/\\]+\.mp4",path):
            self.file(OUTPUT/path.rsplit("/",1)[1],"video/mp4")
        elif path.startswith("/api/jobs/"):
            self.json(JOBS.get(path.rsplit("/",1)[-1],{"state":"failed","detail":"任务不存在。"}))
        elif re.fullmatch(r"/result/[a-f0-9]{32}\.zip",path):
            self.file(CACHE / path.rsplit("/",1)[-1],"application/zip")
        else:
            self.send_error(404)

    def do_POST(self):
        try:
            if self.headers.get("Origin")!=BASE or self.headers.get("X-Canvas-Request")!="1":
                self.json({"error":"请从本地画布页面操作。"},403)
                return
            length=int(self.headers.get("Content-Length","0"))
            if self.path=="/api/assets":
                if not 0<length<=2*1024**3:
                    raise ValueError("素材须小于 2 GB。")
                key=uuid.uuid4().hex
                try:
                    with (CACHE/key).open("wb") as f:
                        remaining=length
                        while remaining:
                            chunk=self.rfile.read(min(remaining,1024**2))
                            if not chunk:
                                raise ValueError("素材上传中断。")
                            f.write(chunk)
                            remaining-=len(chunk)
                except Exception:
                    (CACHE/key).unlink(missing_ok=True)
                    raise
                self.json({"id":key})
                return
            kind=self.path.rsplit("/",1)[-1]
            if self.path not in ("/api/muse","/api/compare","/api/upscale") or not 0<length<1024**2:
                raise ValueError("请求无效。")
            payload=json.loads(self.rfile.read(length))
            job=uuid.uuid4().hex
            JOBS[job]={"state":"queued"}
            threading.Thread(target=work,args=(job,kind,payload),daemon=True).start()
            self.json({"job":job},202)
        except Exception as error:
            self.json({"error":str(error)},400)

if __name__=="__main__":
    import webbrowser
    with ThreadingHTTPServer(("127.0.0.1",PORT),Handler) as server:
        print("视频制作画布 "+BASE,flush=True)
        if "--open" in sys.argv:
            threading.Thread(target=webbrowser.open,args=(BASE,),daemon=True).start()
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass



