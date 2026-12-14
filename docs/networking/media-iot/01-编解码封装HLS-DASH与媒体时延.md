---
title: "编解码、封装、HLS/DASH 与媒体时延"
sidebar_label: "01. 编解码、封装、HLS/DASH 与媒体时延"
sidebar_position: 1
description: "解释媒体从采集到播放的处理环节，区分 Codec、容器、分片传输和缓存。"
tags: ["音视频", "WebRTC", "MQTT"]
---

# 编解码、封装、HLS/DASH 与媒体时延

## 1. 一帧图像怎样进入播放器

```text
采集 → 编码 → 封装/分片 → 网络/CDN
→ 接收缓冲 → 解复用 → 解码 → 渲染
```

Codec 如 H.264、H.265、AV1 描述压缩编码；MP4、MPEG-TS 等描述封装；HLS/DASH 描述清单与分段交付机制。文件后缀不能独自证明编码兼容或硬件解码能力。

GOP 与关键帧影响切入播放和码率切换；较长 GOP 可改善部分压缩效率，但等待关键帧和分片边界会增加启动/切换成本，不是越短或越长越好。

## 2. HLS 与 DASH 的分段模型

播放器读取清单，选择码率表示并拉取媒体片段，再根据缓冲和带宽调整。Master/Media Playlist 与 DASH MPD 的结构不同，不能互换。

HLS 基础见 [RFC 8216](https://www.rfc-editor.org/rfc/rfc8216)。低延迟 HLS 等后续机制应另外核对正式实现文档，不能从“有分片”推出固定延迟值。DASH 的实现与互操作约束可参考 [DASH-IF](https://dashif.org/guidelines/)。

## 3. 清单与片段缓存不同

直播清单持续变化，应控制新鲜度；带不可变序号/版本的媒体段可适合更长缓存。将清单缓存数小时会让播放器看不到新片段；每个片段都强制回源又降低分发效率。

鉴权 URL 的有效期必须覆盖播放与重试窗口，且不把不同用户权限合并成一个公共缓存键。DRM/加密也不代替源站与分发权限。

## 4. 容量算例

1000 路用户平均每路 2 Mbit/s，理想下行载荷为 2 Gbit/s，还未计音频、容器、传输头和重传。若源站每份内容只需向 CDN 回源一次，回源与用户出口不必相等；缓存冷启动和多节点复制会改变结果。

编码消耗与分辨率、帧率、Codec、预设、色深和硬件能力相关，不能仅按总码率估算 GPU/CPU。

## 5. 先看元数据，再分析时延

离线命令仅适用于获得授权的本地媒体，本文未执行：

```bash
ffprobe -v error -show_streams -show_format -of json learning.mp4
```

教学字段摘录：

```json
{"streams":[{"codec_type":"video","codec_name":"h264","width":1920,"height":1080,"avg_frame_rate":"25/1"}],"format":{"format_name":"mov,mp4,m4a,3gp,3g2,mj2","duration":"10.000000"}}
```

25/1 是帧率表示，duration 是该文件容器信息，不是网络时延。ffprobe 会解析媒体文件，面对不可信文件仍需更新工具并隔离资源。[ffprobe 文档](https://ffmpeg.org/ffprobe.html)。

### 5.1 思考与答案 {/* #思考与答案 */}

**问：把 H.264 视频改名为 AV1 文件就能得到 AV1 吗？**

答：不能，扩展名不改变码流，需要实际转码并匹配封装和播放器支持。

**问：CDN 命中率高为何直播仍落后十几秒？**

答：编码、分片、清单更新和播放器缓冲都可能增加时延，不能只看网络命中率。
