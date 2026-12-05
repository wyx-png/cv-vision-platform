/**
 * 图像处理基础工具库（纯 TypeScript + Canvas，浏览器内运行）
 * 提供：图像加载、灰度化、通道分离、RGB/HSV 转换、直方图统计
 */

export interface ChannelData {
  /** R 通道灰度显示 */
  r: ImageData
  /** G 通道灰度显示 */
  g: ImageData
  /** B 通道灰度显示 */
  b: ImageData
}

export interface HsvPlanes {
  /** 色相平面（0-360 映射到 0-255 显示） */
  h: ImageData
  /** 饱和度平面（0-1 映射到 0-255 显示） */
  s: ImageData
  /** 明度平面（0-1 映射到 0-255 显示） */
  v: ImageData
}

export type HistogramChannel = 'gray' | 'r' | 'g' | 'b'

/** 加载图片 URL 为 HTMLImageElement（跨域安全，仅用于本地/同源资源） */
export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error(`图片加载失败: ${src}`))
    img.src = src
  })
}

/** 将图片绘制到 canvas 并读出 ImageData（可选限制最大边长以控制内存） */
export function imageToImageData(img: HTMLImageElement, maxSize = 1024): ImageData {
  const scale = Math.min(1, maxSize / Math.max(img.naturalWidth, img.naturalHeight))
  const w = Math.max(1, Math.round(img.naturalWidth * scale))
  const h = Math.max(1, Math.round(img.naturalHeight * scale))
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(img, 0, 0, w, h)
  return ctx.getImageData(0, 0, w, h)
}

/** 灰度化：Gray = 0.299R + 0.587G + 0.114B（课件公式） */
export function toGrayscale(src: ImageData): ImageData {
  const out = new ImageData(src.width, src.height)
  const d = src.data
  const o = out.data
  for (let i = 0; i < d.length; i += 4) {
    const g = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]
    o[i] = o[i + 1] = o[i + 2] = g
    o[i + 3] = 255
  }
  return out
}

/** 分离 R/G/B 三通道：每通道以灰度图显示（该通道值填充三色） */
export function splitChannels(src: ImageData): ChannelData {
  const d = src.data
  const make = () => new ImageData(src.width, src.height)
  const r = make()
  const g = make()
  const b = make()
  for (let i = 0; i < d.length; i += 4) {
    const v = d[i]
    const vg = d[i + 1]
    const vb = d[i + 2]
    r.data[i] = r.data[i + 1] = r.data[i + 2] = v
    r.data[i + 3] = 255
    g.data[i] = g.data[i + 1] = g.data[i + 2] = vg
    g.data[i + 3] = 255
    b.data[i] = b.data[i + 1] = b.data[i + 2] = vb
    b.data[i + 3] = 255
  }
  return { r, g, b }
}

/** 单像素 RGB → HSV（h: 0-360, s: 0-1, v: 0-1） */
export function rgbToHsvSingle(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255
  const gn = g / 255
  const bn = b / 255
  const max = Math.max(rn, gn, bn)
  const min = Math.min(rn, gn, bn)
  const d = max - min
  let h = 0
  if (d !== 0) {
    if (max === rn) h = ((gn - bn) / d) % 6
    else if (max === gn) h = (bn - rn) / d + 2
    else h = (rn - gn) / d + 4
    h *= 60
    if (h < 0) h += 360
  }
  const s = max === 0 ? 0 : d / max
  const v = max
  return [h, s, v]
}

/** 全图 RGB → HSV 三平面（h: 0-360 显示为 h/360*255，s/v: 0-1 显示为 *255） */
export function rgbToHsv(src: ImageData): HsvPlanes {
  const d = src.data
  const make = () => new ImageData(src.width, src.height)
  const h = make()
  const s = make()
  const v = make()
  for (let i = 0; i < d.length; i += 4) {
    const [hh, ss, vv] = rgbToHsvSingle(d[i], d[i + 1], d[i + 2])
    const hh8 = Math.round((hh / 360) * 255)
    h.data[i] = h.data[i + 1] = h.data[i + 2] = hh8
    h.data[i + 3] = 255
    const s8 = Math.round(ss * 255)
    s.data[i] = s.data[i + 1] = s.data[i + 2] = s8
    s.data[i + 3] = 255
    const v8 = Math.round(vv * 255)
    v.data[i] = v.data[i + 1] = v.data[i + 2] = v8
    v.data[i + 3] = 255
  }
  return { h, s, v }
}

/** 计算直方图（256 级）：gray 或单通道 */
export function computeHistogram(src: ImageData, channel: HistogramChannel = 'gray'): number[] {
  const bins = new Array<number>(256).fill(0)
  const d = src.data
  for (let i = 0; i < d.length; i += 4) {
    let v: number
    if (channel === 'r') v = d[i]
    else if (channel === 'g') v = d[i + 1]
    else if (channel === 'b') v = d[i + 2]
    else v = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]
    bins[Math.round(v)]++
  }
  return bins
}

/** 将 ImageData 绘制到 canvas 上 */
export function putImageDataToCanvas(canvas: HTMLCanvasElement, data: ImageData) {
  canvas.width = data.width
  canvas.height = data.height
  const ctx = canvas.getContext('2d')!
  ctx.putImageData(data, 0, 0)
}

/** 读取图片中指定像素的 RGB 值 */
export function pixelAt(src: ImageData, x: number, y: number): [number, number, number] {
  const i = (y * src.width + x) * 4
  return [src.data[i], src.data[i + 1], src.data[i + 2]]
}
