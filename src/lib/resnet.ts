/**
 * ResNet18 推理 + 类激活热力图（CAM）
 * 推理引擎：onnxruntime-web（wasm 后端），模型与权重放在 public/models/ 下
 * CAM 原理：ResNet18 末端为 全局平均池化(GAP) → 全连接(FC)，因此类别 c 的分数
 * 可直接写成 score_c = Σ_k w_c,k · GAP(A_k)，等价于把 FC 权重搬到特征图上加权求和，
 * 得到与 Grad-CAM 一致的类激活图（GAP 结构下 CAM = Grad-CAM 的精确形式）
 */
import * as ort from 'onnxruntime-web'
import { loadImage } from './image'

const BASE = import.meta.env.BASE_URL
/** 输入节点名与最后一层卷积输出节点名（已作为第二输出固化进模型 resnet18_cam.onnx） */
const LAST_CONV_NODE = '/resnet/encoder/stages.3/layers.1/activation/Relu_output_0'
const INPUT_NODE = 'pixel_values'
const IMAGENET_MEAN = [0.485, 0.456, 0.406]
const IMAGENET_STD = [0.229, 0.224, 0.225]

export interface ResnetSession {
  session: ort.InferenceSession
  /** FC 权重 1000×512（行优先，fp16 转 float32） */
  fcW: Float32Array
  /** FC 偏置 1000 */
  fcB: Float32Array
}

export interface ResnetTop {
  classId: number
  name: string
  prob: number
}

export interface ResnetResult {
  top5: ResnetTop[]
  /** 224×224 热力图（RGBA，已上采样 + 着色） */
  cam: ImageData
  /** 最后一层卷积特征图 512×7×7（未用，保留给过程展示） */
  lastConvShape: [number, number, number]
}

/** 半精度 float16 → float32 */
function fp16ToFloat32(u16: number): number {
  const sign = (u16 & 0x8000) ? -1 : 1
  const exp = (u16 >> 10) & 0x1f
  const frac = u16 & 0x3ff
  if (exp === 0) return sign * Math.pow(2, -14) * (frac / 1024)
  if (exp === 31) return frac === 0 ? sign * Infinity : NaN
  return sign * Math.pow(2, exp - 15) * (1 + frac / 1024)
}

/** 下载并解析 FC 权重（resnet18_fc.bin：magic RFW1 + nOut + nIn + w + b，均 fp16） */
async function loadFcWeights(): Promise<{ w: Float32Array; b: Float32Array }> {
  const resp = await fetch(`${BASE}models/resnet18_fc.bin`)
  const buf = await resp.arrayBuffer()
  const dv = new DataView(buf)
  const nOut = dv.getUint32(4, true)
  const nIn = dv.getUint32(8, true)
  const w = new Float32Array(nOut * nIn)
  for (let i = 0; i < w.length; i++) w[i] = fp16ToFloat32(dv.getUint16(12 + i * 2, true))
  const b = new Float32Array(nOut)
  for (let i = 0; i < nOut; i++) b[i] = fp16ToFloat32(dv.getUint16(12 + w.length * 2 + i * 2, true))
  return { w, b }
}

/** 带进度回调的 fetch（用于 47MB 模型文件下载进度显示） */
async function fetchWithProgress(url: string, onProgress: (fraction: number) => void): Promise<ArrayBuffer> {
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

/**
 * 创建 ResNet18 推理会话（懒加载：首次调用时下载 47MB 模型）
 * @param onProgress 模型下载进度回调（0-1）
 */
export async function createResnetSession(onProgress?: (f: number) => void): Promise<ResnetSession> {
  ort.env.wasm.wasmPaths = `${BASE}models/ort/`
  const [fc, modelBuf] = await Promise.all([
    loadFcWeights(),
    fetchWithProgress(`${BASE}models/resnet18_cam.onnx`, (f) => onProgress?.(f * 0.9)),
  ])
  onProgress?.(0.95)
  const session = await ort.InferenceSession.create(modelBuf, { executionProviders: ['wasm'] })
  onProgress?.(1)
  return { session, fcW: fc.w, fcB: fc.b }
}

/** 图片 cover 裁剪 + 缩放到 224×224，并按 ImageNet 均值/方差归一化为 NCHW */
function preprocess(img: HTMLImageElement): Float32Array {
  const S = 224
  const canvas = document.createElement('canvas')
  canvas.width = S
  canvas.height = S
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  const sw = img.naturalWidth
  const sh = img.naturalHeight
  const scale = Math.max(S / sw, S / sh) // cover：短边填满
  const dw = sw * scale
  const dh = sh * scale
  ctx.drawImage(img, (S - dw) / 2, (S - dh) / 2, dw, dh)
  const data = ctx.getImageData(0, 0, S, S).data
  const out = new Float32Array(3 * S * S)
  for (let p = 0; p < S * S; p++) {
    out[p] = (data[p * 4] / 255 - IMAGENET_MEAN[0]) / IMAGENET_STD[0]
    out[S * S + p] = (data[p * 4 + 1] / 255 - IMAGENET_MEAN[1]) / IMAGENET_STD[1]
    out[2 * S * S + p] = (data[p * 4 + 2] / 255 - IMAGENET_MEAN[2]) / IMAGENET_STD[2]
  }
  return out
}

/** softmax（数值稳定） */
function softmaxScores(logits: Float32Array): Float32Array {
  let max = -Infinity
  for (let i = 0; i < logits.length; i++) if (logits[i] > max) max = logits[i]
  let sum = 0
  const out = new Float32Array(logits.length)
  for (let i = 0; i < logits.length; i++) {
    out[i] = Math.exp(logits[i] - max)
    sum += out[i]
  }
  for (let i = 0; i < logits.length; i++) out[i] /= sum
  return out
}

/** JET 风格热力图配色：v∈[0,1] → RGB */
function jetColor(v: number): [number, number, number] {
  const t = Math.max(0, Math.min(1, v))
  const r = Math.max(0, Math.min(1, 1.5 - Math.abs(4 * t - 3)))
  const g = Math.max(0, Math.min(1, 1.5 - Math.abs(4 * t - 2)))
  const b = Math.max(0, Math.min(1, 1.5 - Math.abs(4 * t - 1)))
  return [r * 255, g * 255, b * 255]
}

/** 双线性上采样 7×7 → 224×224 */
function upsample7To224(map: Float32Array): Float32Array {
  const out = new Float32Array(224 * 224)
  const ratio = 7 / 224
  for (let y = 0; y < 224; y++) {
    const sy = (y + 0.5) * ratio - 0.5
    const y0 = Math.max(0, Math.min(6, Math.floor(sy)))
    const y1 = Math.max(0, Math.min(6, y0 + 1))
    const fy = sy - y0
    for (let x = 0; x < 224; x++) {
      const sx = (x + 0.5) * ratio - 0.5
      const x0 = Math.max(0, Math.min(6, Math.floor(sx)))
      const x1 = Math.max(0, Math.min(6, x0 + 1))
      const fx = sx - x0
      const v =
        map[y0 * 7 + x0] * (1 - fy) * (1 - fx) +
        map[y0 * 7 + x1] * (1 - fy) * fx +
        map[y1 * 7 + x0] * fy * (1 - fx) +
        map[y1 * 7 + x1] * fy * fx
      out[y * 224 + x] = v
    }
  }
  return out
}

/**
 * ResNet18 推理 + CAM 热力图
 * @param s 会话
 * @param src 图片 URL（同源或已加载元素）
 */
export async function classifyResnet(s: ResnetSession, src: string): Promise<ResnetResult> {
  const img = await loadImage(src)
  const input = preprocess(img)
  const feeds: Record<string, ort.Tensor> = {
    [INPUT_NODE]: new ort.Tensor('float32', input, [1, 3, 224, 224]),
  }
  const outNames = [s.session.outputNames[0], LAST_CONV_NODE]
  const outs = await s.session.run(feeds, outNames)
  const logits = (outs[outNames[0]] as ort.Tensor).data as Float32Array
  const lastConv = (outs[LAST_CONV_NODE] as ort.Tensor).data as Float32Array
  const probs = softmaxScores(logits)
  // top5
  const order = Array.from({ length: 1000 }, (_, i) => i).sort((a, b) => probs[b] - probs[a])
  const names: string[] = await (await fetch(`${BASE}models/imagenet_classes.json`)).json()
  const top5 = order.slice(0, 5).map((i) => ({ classId: i, name: names[i], prob: probs[i] }))
  // CAM：top1 类别的 FC 权重加权特征图
  const c = order[0]
  const cam7 = new Float32Array(49)
  for (let k = 0; k < 512; k++) {
    const wk = s.fcW[c * 512 + k]
    for (let p = 0; p < 49; p++) cam7[p] += wk * lastConv[k * 49 + p]
  }
  let min = Infinity
  let max = -Infinity
  for (let p = 0; p < 49; p++) {
    if (cam7[p] < min) min = cam7[p]
    if (cam7[p] > max) max = cam7[p]
  }
  const range = max - min || 1
  for (let p = 0; p < 49; p++) cam7[p] = (cam7[p] - min) / range
  const cam224 = upsample7To224(cam7)
  const heat = new ImageData(224, 224)
  for (let p = 0; p < 224 * 224; p++) {
    const [r, g, b] = jetColor(cam224[p])
    heat.data[p * 4] = r
    heat.data[p * 4 + 1] = g
    heat.data[p * 4 + 2] = b
    heat.data[p * 4 + 3] = Math.round(140 * cam224[p] + 40)
  }
  return { top5, cam: heat, lastConvShape: [512, 7, 7] }
}
