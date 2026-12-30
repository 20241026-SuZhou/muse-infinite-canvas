# Muse 无限画布

在本地规划短视频、整理参考动作和人物素材、管理商品图、记录换装和换品分镜，以及处理生成后的视频。素材保存在当前浏览器和电脑中。

## Windows 快速开始

1. 下载仓库 ZIP 并解压。电脑需要 Python 3.9 或更新版本。安装 Python 时可勾选 **Add Python to PATH**。
2. 双击 `启动本地画布.cmd`。浏览器会打开 `http://127.0.0.1:8761`。使用期间保持启动窗口打开。
3. 按画布节点填入主题、参考视频、人物与商品素材。用「保存项目」备份进度和已导入的媒体。
4. 用「Muse Swap」导出制作包，参考其中的分镜和素材，在自己的 Muse 账号里手动生成视频。
5. 在顶部或「4K 超分」节点导入试片，选处理方式并运行。结果可在页面下载，也会保存在 `outputs/`。

## 4K 处理

- **AI 增强**使用 Real-ESRGAN NCNN Vulkan，需支持 Vulkan 的显卡及驱动。建议先用短片评估处理速度和细节，逐帧处理会占用临时磁盘。
- **普通放大**使用 FFmpeg Lanczos，可在 CPU 上运行。适用于目标是统一输出尺寸的情况。
- 两种方式均维持画幅，并保留输入的音频内容。16:9 输出 3840 × 2160，9:16 输出 2160 × 3840。输入请使用 SDR。
- Windows 首次使用处理功能时，程序复用 PATH 内可用的 FFmpeg，缺少时下载 FFmpeg 与 FFprobe。首次使用 AI 增强还会下载 Real-ESRGAN 程序与模型，依赖缓存在 `.runtime/tools/`。默认下载地址分别来自 [Gyan FFmpeg Builds](https://www.gyan.dev/ffmpeg/builds/) 和 [Real-ESRGAN NCNN Vulkan](https://github.com/xinntao/Real-ESRGAN-ncnn-vulkan)。
- 其他系统可执行 `python3 server.py --open`。请先将 FFmpeg 和 FFprobe 加入 PATH，使用 AI 增强时将 `REALESRGAN_BIN` 指向已安装的 Real-ESRGAN NCNN Vulkan 可执行文件，`models/` 放在该文件旁。

这是独立的本地制作工具。Muse 平台生成与本地画布之间通过用户导出的素材包和导入的试片衔接。

