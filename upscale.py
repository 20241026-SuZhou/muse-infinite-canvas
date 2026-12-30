
import json
import subprocess
from fractions import Fraction

from tools_setup import ai_engine, ffmpeg_path

def run(args):
    result = subprocess.run([str(argument) for argument in args], capture_output=True, text=True,
                            encoding="utf-8", errors="replace")
    if result.returncode:
        raise RuntimeError((result.stderr or result.stdout or "视频处理失败").strip()[-650:])
    return result.stdout

def upscale_video(source, target, mode, scratch, progress):
    progress("正在检查视频和本地依赖，首次运行可能需要下载。")
    ffmpeg = [ffmpeg_path("ffmpeg"), "-hide_banner", "-loglevel", "error", "-nostdin"]
    probe = run([ffmpeg_path("ffprobe"),"-v","error","-show_streams","-of","json",source])
    video = next((item for item in json.loads(probe)["streams"] if item["codec_type"]=="video"),None)
    if not video:
        raise ValueError("素材没有视频轨道。")
    width,height = video["width"],video["height"]
    if any(abs(int(item.get("rotation",0)))%180==90 for item in video.get("side_data_list",[])):
        width,height = height,width
    aspect = video.get("sample_aspect_ratio")
    if aspect not in (None, "0:1", "1:1", "N/A"):
        ratio = Fraction(aspect.replace(":","/"))
        if width == video["width"]:
            width = round(width*ratio)
        else:
            height = round(height*ratio)
    if max(width,height) >= 3840:
        raise ValueError("源视频长边已达到 3840 像素。")
    if video.get("color_transfer") in ("smpte2084","arib-std-b67"):
        raise ValueError("请先将 HDR 视频导出为 SDR。")
    scale = 3840/max(width,height)
    output = [max(2,round(value*scale/2)*2) for value in (width,height)]
    video_filter = f"scale={output[0]}:{output[1]}:flags=lanczos,setsar=1"
    encoding = ["-vf",video_filter,"-c:v","libx264","-preset","fast","-crf","18","-pix_fmt","yuv420p",
                "-c:a","aac","-b:a","192k","-movflags","+faststart",target]
    if mode == "lanczos":
        progress("正在以 Lanczos 放大并编码视频。")
        run([*ffmpeg,"-i",source,"-map","0:v:0","-map","0:a:0?",*encoding])
        return
    progress("正在准备 Real-ESRGAN 程序和模型。")
    engine,models = ai_engine()
    rate = str(Fraction(video.get("avg_frame_rate") or "30/1") or Fraction(30))
    frames,enhanced = scratch/"frames",scratch/"enhanced"
    frames.mkdir()
    enhanced.mkdir()
    progress("正在提取视频帧。长视频会使用较多临时磁盘空间。")
    run([*ffmpeg,"-i",source,"-map","0:v:0","-vf","fps="+rate,"-threads","2",frames/"%08d.png"])
    progress("正在用 Real-ESRGAN 逐帧增强。")
    run([engine,"-i",frames,"-o",enhanced,"-m",models,"-n","realesrgan-x4plus","-s","4","-t","192","-f","png"])
    if len(list(enhanced.glob("*.png"))) != len(list(frames.glob("*.png"))):
        raise RuntimeError("AI 增强输出帧数不完整，请检查显卡是否支持 Vulkan，或选择普通放大。")
    progress("正在合成 4K 视频与原音轨。")
    run([*ffmpeg,"-framerate",rate,"-i",enhanced/"%08d.png","-i",source,
         "-map","0:v:0","-map","1:a:0?",*encoding])

