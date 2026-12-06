/**
 * YOLOv8n 推理（onnxruntime-web，wasm）
 * 模型：public/models/yolov8n.onnx，输入 1×3×640×640（letterbox + /255 归一化），
 * 输出 1×84×8400：每行依次为 cx/cy/w/h（640 尺度像素坐标）与 80 类分数（已 sigmoid）
 * 后处理：置信度过滤 → 自实现 NMS → 坐标映射回原图
 */
import * as ort from 'onnxruntime-web'

export const COCO_CLASSES = [
  'person', 'bicycle', 'car', 'motorcycle', 'airplane', 'bus', 'train', 'truck', 'boat',
  'traffic light', 'fire hydrant', 'stop sign', 'parking meter', 'bench', 'bird', 'cat',
  'dog', 'horse', 'sheep', 'cow', 'elephant', 'bear', 'zebra', 'giraffe', 'backpack',
  'umbrella', 'handbag', 'tie', 'suitcase', 'frisbee', 'skis', 'snowboard', 'sports ball',
  'kite', 'baseball bat', 'baseball glove', 'skateboard', 'surfboard', 'tennis racket',
  'bottle', 'wine glass', 'cup', 'fork', 'knife', 'spoon', 'bowl', 'banana', 'apple',
  'sandwich', 'orange', 'broccoli', 'carrot', 'hot dog', 'pizza', 'donut', 'cake', 'chair',
  'couch', 'potted plant', 'bed', 'dining table', 'toilet', 'tv', 'laptop', 'mouse',
  'remote', 'keyboard', 'cell phone', 'microwave', 'oven', 'toaster', 'sink', 'refrigerator',
  'book', 'clock', 'vase', 'scissors', 'teddy bear', 'hair drier', 'toothbrush',
]

export interface YoloSession {
  session: ort.InferenceSession
  inputName: string
}

/** 检测框（原图像素坐标） */
export interface YoloBox {
  x1: number
  y1: number
  x2: number
  y2: number
  score: number
  classId: number
  name: string
}

export interface YoloResult {
  boxes: YoloBox[]
  /** 置信度过滤前的候选数（NMS 前） */
  rawCount: number
  /** 推理耗时 ms（不含预处理） */
  timeMs: number
}

/** 带进度回调的 fetch */
async function fetchWithProgress(url: string, onProgress: (f: number) => void): Promise<ArrayBuffer> {
  const resp = await fetch(url)
  if (!resp.ok || !resp.body) throw new Error(`模型下载失败: ${resp.status}`)
  const total = Number(resp.headers.get('Content-Length') ?? 0)
  const reader = resp.body.getReader()
  const chunks: Uint8Array[] = []
  let loaded = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (value) {
      chunks.push(value)
      loaded += value.length
      if (total > 0) onProgress(loaded / total)
    }
  }
  const out = new Uint8Array(loaded)
  let off = 0
  for (const c of chunks) {
    out.set(c, off)
    off += c.length
  }
  return out.buffer
}

/** 创建 YOLOv8n 推理会话（懒加载，下载 ~12.8MB 模型） */
export async function createYoloSession(onProgress?: (f: number) => void): Promise<YoloSession> {
  const BASE = import.meta.env.BASE_URL
  ort.env.wasm.wasmPaths = `${BASE}models/ort/`
  const buf = await fetchWithProgress(`${BASE}models/yolov8n.onnx`, (f) => onProgress?.(f * 0.92))
  onProgress?.(0.95)
  const session = await ort.InferenceSession.create(buf, { executionProviders: ['wasm'] })
  onProgress?.(1)
  return { session, inputName: session.inputNames[0] }
}

/**
 * letterbox 预处理：等比缩放到 640×640（长边贴边，短边灰边 114 填充）
 * @returns 输入张量 + 缩放系数与偏移（用于把检测框映射回原图）
 */
export function preprocessYolo(
  src: HTMLImageElement | HTMLCanvasElement,
): { input: Float32Array; scale: number; dx: number; dy: number } {
  const S = 640
  const sw = 'naturalWidth' in src ? src.naturalWidth : src.width
  const sh = 'naturalHeight' in src ? src.naturalHeight : src.height
  const canvas = document.createElement('canvas')
  canvas.width = S
  canvas.height = S
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  const scale = Math.min(S / sw, S / sh)
  const dw = Math.round(sw * scale)
  const dh = Math.round(sh * scale)
  const dx = Math.floor((S - dw) / 2)
  const dy = Math.floor((S - dh) / 2)
  ctx.fillStyle = '#727272' // 114 灰
  ctx.fillRect(0, 0, S, S)
  ctx.drawImage(src, dx, dy, dw, dh)
  const data = ctx.getImageData(0, 0, S, S).data
  const input = new Float32Array(3 * S * S)
  for (let p = 0; p < S * S; p++) {
    input[p] = data[p * 4] / 255
    input[S * S + p] = data[p * 4 + 1] / 255
    input[2 * S * S + p] = data[p * 4 + 2] / 255
  }
  return { input, scale, dx, dy }
}

/** 从 1×84×8400 输出解码出检测框（640 尺度坐标） */
export function decodeYoloOutput(out: Float32Array, confThr: number): YoloBox[] {
  const anchors = out.length / 84
  const boxes: YoloBox[] = []
  for (let a = 0; a < anchors; a++) {
    // 先找最高分类分数（scores 已 sigmoid）
    let bestC = 0
    let bestS = 0
    for (let c = 0; c < 80; c++) {
      const s = out[(4 + c) * anchors + a]
      if (s > bestS) {
        bestS = s
        bestC = c
      }
    }
    if (bestS < confThr) continue
    const cx = out[a] // row0
    const cy = out[anchors + a] // row1
    const w = out[2 * anchors + a] // row2
    const h = out[3 * anchors + a] // row3
    boxes.push({
      x1: cx - w / 2,
      y1: cy - h / 2,
      x2: cx + w / 2,
      y2: cy + h / 2,
      score: bestS,
      classId: bestC,
      name: COCO_CLASSES[bestC],
    })
  }
  return boxes
}

/** 两框交并比 IoU = 交集面积 / 并集面积 */
export function boxIoU(a: YoloBox, b: YoloBox): number {
  const ix = Math.max(0, Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1))
  const iy = Math.max(0, Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1))
  const inter = ix * iy
  if (inter === 0) return 0
  const areaA = (a.x2 - a.x1) * (a.y2 - a.y1)
  const areaB = (b.x2 - b.x1) * (b.y2 - b.y1)
  return inter / (areaA + areaB - inter)
}

/**
 * 非极大值抑制（NMS）：按分数从高到低排序，依次保留，抑制与已保留框 IoU 超阈值的框
 * @returns 保留框的下标（按分数降序）
 */
export function nms(boxes: YoloBox[], iouThr: number): number[] {
  const order = Array.from({ length: boxes.length }, (_, i) => i).sort((a, b) => boxes[b].score - boxes[a].score)
  const keep: number[] = []
  for (const i of order) {
    let suppressed = false
    for (const k of keep) {
      if (boxIoU(boxes[i], boxes[k]) > iouThr) {
        suppressed = true
        break
      }
    }
    if (!suppressed) keep.push(i)
  }
  return keep
}

/**
 * 完整推理：预处理 → 前向 → 解码 → NMS → 映射回原图坐标
 */
export async function runYolo(
  s: YoloSession,
  src: HTMLImageElement | HTMLCanvasElement,
  confThr = 0.25,
  iouThr = 0.45,
): Promise<YoloResult> {
  const sw = 'naturalWidth' in src ? src.naturalWidth : src.width
  const sh = 'naturalHeight' in src ? src.naturalHeight : src.height
  const { input, scale, dx, dy } = preprocessYolo(src)
  const feeds: Record<string, ort.Tensor> = {
    [s.inputName]: new ort.Tensor('float32', input, [1, 3, 640, 640]),
  }
  const t0 = performance.now()
  const outs = await s.session.run(feeds)
  const timeMs = performance.now() - t0
  const outName = s.session.outputNames[0]
  const raw = (outs[outName] as ort.Tensor).data as Float32Array
  const cand = decodeYoloOutput(raw, confThr)
  const keep = nms(cand, iouThr)
  const boxes = keep.map((i) => {
    const b = cand[i]
    return {
      ...b,
      // 映射回原图坐标并裁剪到原图范围
      x1: Math.max(0, Math.min(sw, (b.x1 - dx) / scale)),
      y1: Math.max(0, Math.min(sh, (b.y1 - dy) / scale)),
      x2: Math.max(0, Math.min(sw, (b.x2 - dx) / scale)),
      y2: Math.max(0, Math.min(sh, (b.y2 - dy) / scale)),
      score: b.score,
      classId: b.classId,
      name: b.name,
    }
  })
  return { boxes, rawCount: cand.length, timeMs }
}
