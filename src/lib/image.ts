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

// ==================== 噪声与滤波（图像滤波模块） ====================

/** 复制一份 ImageData（不共享底层数据） */
export function cloneImageData(src: ImageData): ImageData {
  return new ImageData(new Uint8ClampedArray(src.data), src.width, src.height)
}

/** 像素值裁剪到 0-255 */
function clamp255(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v
}

/** 坐标裁剪到图像边界内（边缘延拓用） */
function clampIndex(v: number, max: number): number {
  return v < 0 ? 0 : v >= max ? max - 1 : v
}

/** 标准正态分布随机数（Box-Muller 变换） */
function gaussianRandom(): number {
  let u = 0
  let v = 0
  while (u === 0) u = Math.random()
  while (v === 0) v = Math.random()
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
}

/** 椒盐噪声：density 比例的像素随机置为纯黑或纯白（三通道同时置值） */
export function addSaltPepperNoise(src: ImageData, density: number): ImageData {
  const out = cloneImageData(src)
  const d = out.data
  for (let i = 0; i < d.length; i += 4) {
    if (Math.random() < density) {
      const v = Math.random() < 0.5 ? 0 : 255
      d[i] = d[i + 1] = d[i + 2] = v
    }
  }
  return out
}

/** 高斯噪声：每个通道叠加均值 0、标准差 sigma 的高斯随机数 */
export function addGaussianNoise(src: ImageData, sigma: number): ImageData {
  const out = cloneImageData(src)
  const d = out.data
  for (let i = 0; i < d.length; i += 4) {
    d[i] = clamp255(d[i] + gaussianRandom() * sigma)
    d[i + 1] = clamp255(d[i + 1] + gaussianRandom() * sigma)
    d[i + 2] = clamp255(d[i + 2] + gaussianRandom() * sigma)
  }
  return out
}

/**
 * 通用 2D 卷积：三通道分别与 kernel（kSize×kSize，行优先）卷积，
 * 边缘按最近像素延拓。核是否归一化由调用方决定。
 */
export function convolve(src: ImageData, kernel: number[], kSize: number): ImageData {
  const out = cloneImageData(src)
  const w = src.width
  const h = src.height
  const half = Math.floor(kSize / 2)
  const sd = src.data
  const od = out.data
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let r = 0
      let g = 0
      let b = 0
      for (let ky = 0; ky < kSize; ky++) {
        const yy = clampIndex(y + ky - half, h)
        for (let kx = 0; kx < kSize; kx++) {
          const xx = clampIndex(x + kx - half, w)
          const wgt = kernel[ky * kSize + kx]
          const idx = (yy * w + xx) * 4
          r += wgt * sd[idx]
          g += wgt * sd[idx + 1]
          b += wgt * sd[idx + 2]
        }
      }
      const i = (y * w + x) * 4
      od[i] = clamp255(r)
      od[i + 1] = clamp255(g)
      od[i + 2] = clamp255(b)
      od[i + 3] = 255
    }
  }
  return out
}

/** 一维高斯核（已归一化，和为 1），用于可分离高斯滤波与核可视化 */
export function makeGaussianKernel1D(sigma: number, kSize: number): number[] {
  const half = Math.floor(kSize / 2)
  const k = new Array<number>(kSize)
  let sum = 0
  for (let i = 0; i < kSize; i++) {
    const x = i - half
    const v = Math.exp(-(x * x) / (2 * sigma * sigma))
    k[i] = v
    sum += v
  }
  return k.map((v) => v / sum)
}

/** 沿某一方向做一维卷积（axis: 'h' 水平 / 'v' 垂直），供可分离滤波使用 */
function convolve1D(src: ImageData, kernel: number[], axis: 'h' | 'v'): ImageData {
  const out = cloneImageData(src)
  const w = src.width
  const h = src.height
  const half = Math.floor(kernel.length / 2)
  const sd = src.data
  const od = out.data
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let r = 0
      let g = 0
      let b = 0
      for (let t = 0; t < kernel.length; t++) {
        const wgt = kernel[t]
        const xx = axis === 'h' ? clampIndex(x + t - half, w) : x
        const yy = axis === 'v' ? clampIndex(y + t - half, h) : y
        const idx = (yy * w + xx) * 4
        r += wgt * sd[idx]
        g += wgt * sd[idx + 1]
        b += wgt * sd[idx + 2]
      }
      const i = (y * w + x) * 4
      od[i] = clamp255(r)
      od[i + 1] = clamp255(g)
      od[i + 2] = clamp255(b)
      od[i + 3] = 255
    }
  }
  return out
}

/** 均值滤波：kSize×kSize 邻域平均（线性低通） */
export function meanFilter(src: ImageData, kSize: number): ImageData {
  const n = kSize * kSize
  const kernel = new Array<number>(n).fill(1 / n)
  return convolve(src, kernel, kSize)
}

/** 高斯滤波：σ 控制平滑强度，先水平后垂直两次一维卷积（可分离，速度快） */
export function gaussianFilter(src: ImageData, kSize: number, sigma: number): ImageData {
  const k = makeGaussianKernel1D(sigma, kSize)
  const tmp = convolve1D(src, k, 'h')
  return convolve1D(tmp, k, 'v')
}

/** 中值滤波：取邻域像素值中位数（非线性，对椒盐噪声效果显著） */
export function medianFilter(src: ImageData, kSize: number): ImageData {
  const out = cloneImageData(src)
  const w = src.width
  const h = src.height
  const half = Math.floor(kSize / 2)
  const sd = src.data
  const od = out.data
  const hist = new Int32Array(256)
  const total = kSize * kSize
  const target = total >> 1
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4
      for (let c = 0; c < 3; c++) {
        hist.fill(0)
        for (let ky = 0; ky < kSize; ky++) {
          const yy = clampIndex(y + ky - half, h)
          for (let kx = 0; kx < kSize; kx++) {
            const xx = clampIndex(x + kx - half, w)
            hist[sd[(yy * w + xx) * 4 + c]]++
          }
        }
        // 累加计数直到超过半数：当前值即中位数
        let acc = 0
        let m = 0
        while (acc + hist[m] <= target) {
          acc += hist[m]
          m++
        }
        od[i + c] = m
      }
      od[i + 3] = 255
    }
  }
  return out
}

/** 双边滤波：空间高斯核 × 值域高斯核（像素差越小权重越大），去噪同时保留边缘 */
export function bilateralFilter(
  src: ImageData,
  kSize: number,
  sigmaSpace: number,
  sigmaRange: number,
): ImageData {
  const out = cloneImageData(src)
  const w = src.width
  const h = src.height
  const half = Math.floor(kSize / 2)
  const sd = src.data
  const od = out.data
  const g1 = makeGaussianKernel1D(sigmaSpace, kSize)
  // 值域权重查找表：exp(-d² / (2σr²))，d = 通道值之差（0-255）
  const rangeLut = new Float64Array(256)
  for (let d = 0; d < 256; d++) {
    rangeLut[d] = Math.exp(-(d * d) / (2 * sigmaRange * sigmaRange))
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4
      const cr = sd[i]
      const cg = sd[i + 1]
      const cb = sd[i + 2]
      let wr = 0
      let wg = 0
      let wb = 0
      let nr = 0
      let ng = 0
      let nb = 0
      for (let ky = 0; ky < kSize; ky++) {
        const yy = clampIndex(y + ky - half, h)
        for (let kx = 0; kx < kSize; kx++) {
          const xx = clampIndex(x + kx - half, w)
          const ws = g1[ky] * g1[kx]
          const j = (yy * w + xx) * 4
          const wrd = ws * rangeLut[Math.abs(sd[j] - cr)]
          const wgd = ws * rangeLut[Math.abs(sd[j + 1] - cg)]
          const wbd = ws * rangeLut[Math.abs(sd[j + 2] - cb)]
          wr += wrd
          nr += wrd * sd[j]
          wg += wgd
          ng += wgd * sd[j + 1]
          wb += wbd
          nb += wbd * sd[j + 2]
        }
      }
      od[i] = nr / wr
      od[i + 1] = ng / wg
      od[i + 2] = nb / wb
      od[i + 3] = 255
    }
  }
  return out
}
