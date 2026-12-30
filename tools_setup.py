
import os
import shutil
import urllib.request
import zipfile
from functools import lru_cache
from pathlib import Path

TOOLS = Path(__file__).resolve().parent / ".runtime" / "tools"
FFMPEG = "https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip"
REALESRGAN = "https://github.com/xinntao/Real-ESRGAN-ncnn-vulkan/releases/download/v0.2.5.0/realesrgan-ncnn-vulkan-20220424-windows.zip"

def download_zip(url, target):
    target.parent.mkdir(parents=True, exist_ok=True)
    try:
        with urllib.request.urlopen(url, timeout=90) as response, target.open("wb") as out:
            shutil.copyfileobj(response, out)
        return zipfile.ZipFile(target)
    except Exception as error:
        target.unlink(missing_ok=True)
        raise RuntimeError("依赖下载失败，请检查网络后重试。") from error

def extract_file(archive, entry, target):
    target.parent.mkdir(parents=True, exist_ok=True)
    pending = target.with_suffix(target.suffix + ".part")
    with archive.open(entry) as source, pending.open("wb") as out:
        shutil.copyfileobj(source, out)
    pending.replace(target)

@lru_cache
def ffmpeg_bundle():
    if os.name != "nt":
        raise RuntimeError("请先安装 FFmpeg，并将 ffmpeg 和 ffprobe 加入 PATH。")
    package = TOOLS / "ffmpeg.zip"
    try:
        with download_zip(FFMPEG, package) as archive:
            for tool in ("ffmpeg", "ffprobe"):
                name = tool + ".exe"
                entry = next(member for member in archive.namelist() if member.endswith("/bin/" + name))
                extract_file(archive, entry, TOOLS / name)
    finally:
        package.unlink(missing_ok=True)

def ffmpeg_path(tool):
    installed = shutil.which(tool)
    if installed:
        return installed
    target = TOOLS / (tool + ".exe")
    if not target.is_file():
        ffmpeg_bundle()
    return str(target)

def ai_engine():
    override = os.environ.get("REALESRGAN_BIN")
    executable = Path(override).expanduser().resolve() if override else TOOLS / "realesrgan-ncnn-vulkan.exe"
    models = executable.parent / "models"
    model_names = {"realesrgan-x4plus.bin", "realesrgan-x4plus.param"}
    if executable.is_file() and all((models / name).is_file() for name in model_names):
        return executable, models
    if override or os.name != "nt":
        raise RuntimeError("请将 REALESRGAN_BIN 设为 Real-ESRGAN NCNN Vulkan 可执行文件的路径，并保留其 models 目录。")
    package = TOOLS / "realesrgan.zip"
    names = {executable.name, "vcomp140.dll", *model_names}
    try:
        with download_zip(REALESRGAN, package) as archive:
            for entry in archive.namelist():
                name = entry.rsplit("/",1)[-1]
                if name in names:
                    extract_file(archive,entry,(models if name in model_names else executable.parent)/name)
    finally:
        package.unlink(missing_ok=True)
    if not executable.is_file() or not all((models / name).is_file() for name in model_names):
        raise RuntimeError("Real-ESRGAN 安装包缺少程序或模型。")
    return executable, models

