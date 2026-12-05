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

// ==================== 图像增强（图像增强模块） ====================

/** HSV → RGB（h: 0-360, s: 0-1, v: 0-1） */
export function hsvToRgbSingle(h: number, s: number, v: number): [number, number, number] {
  const c = v * s
  const hp = ((h % 360) / 60 + 360) % 6
  const x = c * (1 - Math.abs((hp % 2) - 1))
  let r = 0
  let g = 0
  let b = 0
  if (hp < 1) {
    r = c
    g = x
  } else if (hp < 2) {
    r = x
    g = c
  } else if (hp < 3) {
    g = c
    b = x
  } else if (hp < 4) {
    g = x
    b = c
  } else if (hp < 5) {
    r = x
    b = c
  } else {
    r = c
    b = x
  }
  const m = v - c
  return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)]
}

/** 直方图均衡化（单通道灰度图）：按累积分布函数 CDF 映射到 0-255 */
export function equalizeSingleChannel(src: ImageData): ImageData {
  const bins = computeHistogram(src, 'gray')
  const total = src.width * src.height
  const cdf = new Float32Array(256)
  let acc = 0
  for (let i = 0; i < 256; i++) {
    acc += bins[i]
    cdf[i] = acc
  }
  let cdfMin = 0
  for (let i = 0; i < 256; i++) {
    if (cdf[i] > 0) {
      cdfMin = cdf[i]
      break
    }
  }
  const denom = Math.max(1, total - cdfMin)
  const map = new Uint8Array(256)
  for (let i = 0; i < 256; i++) {
    map[i] = Math.round(((cdf[i] - cdfMin) / denom) * 255)
  }
  const out = new ImageData(src.width, src.height)
  const d = src.data
  const o = out.data
  for (let i = 0; i < d.length; i += 4) {
    const v = map[d[i]]
    o[i] = o[i + 1] = o[i + 2] = v
    o[i + 3] = 255
  }
  return out
}

/** 直方图均衡化：灰度输出 */
export function equalizeHistogram(src: ImageData): ImageData {
  return equalizeSingleChannel(toGrayscale(src))
}

/** 直方图均衡化（彩色）：HSV 空间均衡 V 平面后转回 RGB */
export function equalizeHistogramColor(src: ImageData): ImageData {
  const hsv = rgbToHsv(src)
  const vEq = equalizeSingleChannel(hsv.v)
  const out = new ImageData(src.width, src.height)
  const d = src.data
  const o = out.data
  for (let i = 0; i < d.length; i += 4) {
    const hh = (hsv.h.data[i] / 255) * 360
    const ss = hsv.s.data[i] / 255
    const vv = vEq.data[i] / 255
    const [r, g, b] = hsvToRgbSingle(hh, ss, vv)
    o[i] = r
    o[i + 1] = g
    o[i + 2] = b
    o[i + 3] = 255
  }
  return out
}

/** CLAHE：分块直方图均衡 + 对比度限制 + 双线性插值（灰度输出） */
export function clahe(src: ImageData, tileSize: number, clipLimit: number): ImageData {
  const gray = toGrayscale(src)
  const w = gray.width
  const h = gray.height
  const tilesX = Math.max(1, Math.ceil(w / tileSize))
  const tilesY = Math.max(1, Math.ceil(h / tileSize))
  // 每块计算"裁剪 + 重分配 + CDF"映射
  const maps: Uint8Array[] = []
  for (let ty = 0; ty < tilesY; ty++) {
    for (let tx = 0; tx < tilesX; tx++) {
      const x0 = Math.floor((tx * w) / tilesX)
      const x1 = Math.floor(((tx + 1) * w) / tilesX)
      const y0 = Math.floor((ty * h) / tilesY)
      const y1 = Math.floor(((ty + 1) * h) / tilesY)
      const bins = new Float32Array(256)
      const n = (x1 - x0) * (y1 - y0)
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) bins[gray.data[(y * w + x) * 4]]++
      }
      // 对比度限制：超过上限的计数裁剪后均匀重分配
      const clip = Math.max(1, (clipLimit * n) / 256)
      let excess = 0
      for (let i = 0; i < 256; i++) {
        if (bins[i] > clip) {
          excess += bins[i] - clip
          bins[i] = clip
        }
      }
      const add = excess / 256
      const cdf = new Float32Array(256)
      let acc = 0
      for (let i = 0; i < 256; i++) {
        acc += bins[i] + add
        cdf[i] = acc
      }
      let cdfMin = 0
      for (let i = 0; i < 256; i++) {
        if (cdf[i] > 0) {
          cdfMin = cdf[i]
          break
        }
      }
      const denom = Math.max(1, n - cdfMin)
      const map = new Uint8Array(256)
      for (let i = 0; i < 256; i++) {
        map[i] = Math.round(((cdf[i] - cdfMin) / denom) * 255)
      }
      maps.push(map)
    }
  }
  // 双线性插值：像素使用周围 4 块的映射加权，避免块边界伪影
  const out = new ImageData(w, h)
  const d = gray.data
  const o = out.data
  const tileW = w / tilesX
  const tileH = h / tilesY
  const mapAt = (tx: number, ty: number): Uint8Array =>
    maps[Math.min(tilesY - 1, Math.max(0, ty)) * tilesX + Math.min(tilesX - 1, Math.max(0, tx))]
  for (let y = 0; y < h; y++) {
    const fy = (y + 0.5) / tileH - 0.5
    const ty = Math.max(0, Math.floor(fy))
    const wy = fy - ty
    for (let x = 0; x < w; x++) {
      const fx = (x + 0.5) / tileW - 0.5
      const tx = Math.max(0, Math.floor(fx))
      const wx = fx - tx
      const v = d[(y * w + x) * 4]
      const v00 = mapAt(tx, ty)[v]
      const v10 = mapAt(tx + 1, ty)[v]
      const v01 = mapAt(tx, ty + 1)[v]
      const v11 = mapAt(tx + 1, ty + 1)[v]
      const val = (v00 * (1 - wx) + v10 * wx) * (1 - wy) + (v01 * (1 - wx) + v11 * wx) * wy
      const i = (y * w + x) * 4
      const vv = Math.round(val)
      o[i] = o[i + 1] = o[i + 2] = vv
      o[i + 3] = 255
    }
  }
  return out
}

/** 伽马校正：out = 255 × (in/255)^γ（γ<1 提亮暗部，γ>1 压暗高光） */
export function gammaCorrect(src: ImageData, gamma: number): ImageData {
  const out = cloneImageData(src)
  const d = out.data
  const lut = new Uint8Array(256)
  for (let i = 0; i < 256; i++) {
    lut[i] = Math.round(255 * Math.pow(i / 255, gamma))
  }
  for (let i = 0; i < d.length; i += 4) {
    d[i] = lut[d[i]]
    d[i + 1] = lut[d[i + 1]]
    d[i + 2] = lut[d[i + 2]]
  }
  return out
}

/** 拉普拉斯锐化：out = in + k × ∇²(in)，∇² = 4×中心 − 上下左右 */
export function laplacianSharpen(src: ImageData, k: number): ImageData {
  const out = cloneImageData(src)
  const w = src.width
  const h = src.height
  const sd = src.data
  const od = out.data
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4
      const xl = clampIndex(x - 1, w)
      const xr = clampIndex(x + 1, w)
      const yu = clampIndex(y - 1, h)
      const yd = clampIndex(y + 1, h)
      for (let c = 0; c < 3; c++) {
        const center = sd[i + c]
        const lap =
          4 * center -
          sd[(y * w + xl) * 4 + c] -
          sd[(y * w + xr) * 4 + c] -
          sd[(yu * w + x) * 4 + c] -
          sd[(yd * w + x) * 4 + c]
        od[i + c] = clamp255(center + k * lap)
      }
    }
  }
  return out
}

/** 反锐化掩模：out = in + k × (in − 高斯模糊(in))，突出高频细节 */
export function unsharpMask(src: ImageData, k: number, kSize: number, sigma: number): ImageData {
  const blur = gaussianFilter(src, kSize, sigma)
  const out = cloneImageData(src)
  const sd = src.data
  const bd = blur.data
  const od = out.data
  for (let i = 0; i < sd.length; i += 4) {
    od[i] = clamp255(sd[i] + k * (sd[i] - bd[i]))
    od[i + 1] = clamp255(sd[i + 1] + k * (sd[i + 1] - bd[i + 1]))
    od[i + 2] = clamp255(sd[i + 2] + k * (sd[i + 2] - bd[i + 2]))
  }
  return out
}

// ==================== 卷积实验室 ====================

export interface RawConvolveResult {
  r: Float32Array
  g: Float32Array
  b: Float32Array
}

/**
 * 通用 2D 卷积（不裁剪输出）：三通道分别与 kernel（kSize×kSize，行优先）卷积，
 * 返回 Float32Array（保留负值/超范围值，供卷积实验室按显示模式可视化）。
 */
export function convolveRaw(src: ImageData, kernel: number[], kSize: number): RawConvolveResult {
  const w = src.width
  const h = src.height
  const half = Math.floor(kSize / 2)
  const sd = src.data
  const r = new Float32Array(w * h)
  const g = new Float32Array(w * h)
  const b = new Float32Array(w * h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sr = 0
      let sg = 0
      let sb = 0
      for (let ky = 0; ky < kSize; ky++) {
        const yy = clampIndex(y + ky - half, h)
        for (let kx = 0; kx < kSize; kx++) {
          const xx = clampIndex(x + kx - half, w)
          const wgt = kernel[ky * kSize + kx]
          const idx = (yy * w + xx) * 4
          sr += wgt * sd[idx]
          sg += wgt * sd[idx + 1]
          sb += wgt * sd[idx + 2]
        }
      }
      const p = y * w + x
      r[p] = sr
      g[p] = sg
      b[p] = sb
    }
  }
  return { r, g, b }
}

// ==================== 边缘检测 ====================

/** 梯度结果：幅值图（0-255 归一化显示）+ 方向（弧度）+ 原始 Gx/Gy */
export interface GradientResult {
  /** 梯度幅值 |∇I|，按整幅最大值归一化到 0-255 */
  mag: ImageData
  /** 梯度方向 θ = atan2(Gy, Gx)，弧度（-π ~ π） */
  angle: Float32Array
  /** 水平梯度 Gx（未裁剪，未归一化） */
  gx: Float32Array
  /** 垂直梯度 Gy（未裁剪，未归一化） */
  gy: Float32Array
}

/** 经典算子卷积核（行优先，可直接用于 KernelMatrix 展示） */
export const ROBERTS_X = [1, 0, 0, -1]
export const ROBERTS_Y = [0, 1, -1, 0]
export const SOBEL_X = [-1, 0, 1, -2, 0, 2, -1, 0, 1]
export const SOBEL_Y = [-1, -2, -1, 0, 0, 0, 1, 2, 1]
export const PREWITT_X = [-1, 0, 1, -1, 0, 1, -1, 0, 1]
export const PREWITT_Y = [-1, -1, -1, 0, 0, 0, 1, 1, 1]
export const LAPLACE_4 = [0, 1, 0, 1, -4, 1, 0, 1, 0]

/** 由 Gx/Gy 生成幅值图（0-255 归一化）与方向数组 */
function finishGradient(w: number, h: number, gx: Float32Array, gy: Float32Array): GradientResult {
  let max = 0
  for (let p = 0; p < w * h; p++) {
    const m = Math.hypot(gx[p], gy[p])
    if (m > max) max = m
  }
  const scale = max > 0 ? 255 / max : 1
  const mag = new ImageData(w, h)
  const angle = new Float32Array(w * h)
  for (let p = 0; p < w * h; p++) {
    const m = Math.hypot(gx[p], gy[p]) * scale
    mag.data[p * 4] = mag.data[p * 4 + 1] = mag.data[p * 4 + 2] = m
    mag.data[p * 4 + 3] = 255
    angle[p] = Math.atan2(gy[p], gx[p])
  }
  return { mag, angle, gx, gy }
}

/** 3×3 双核梯度（Sobel/Prewitt 通用）：灰度图上分别卷积 Gx/Gy 核 */
function gradientWithKernels(src: ImageData, kx: number[], ky: number[], kSize: number): GradientResult {
  const gray = toGrayscale(src)
  const w = gray.width
  const h = gray.height
  const half = Math.floor(kSize / 2)
  const d = gray.data
  const gx = new Float32Array(w * h)
  const gy = new Float32Array(w * h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sx = 0
      let sy = 0
      for (let ky0 = 0; ky0 < kSize; ky0++) {
        const yy = clampIndex(y + ky0 - half, h)
        for (let kx0 = 0; kx0 < kSize; kx0++) {
          const xx = clampIndex(x + kx0 - half, w)
          const v = d[(yy * w + xx) * 4]
          sx += kx[ky0 * kSize + kx0] * v
          sy += ky[ky0 * kSize + kx0] * v
        }
      }
      const p = y * w + x
      gx[p] = sx
      gy[p] = sy
    }
  }
  return finishGradient(w, h, gx, gy)
}

/** Roberts 交叉差分（2×2 对角差分，中心点在 (x+0.5, y+0.5) 处） */
export function gradientRoberts(src: ImageData): GradientResult {
  const gray = toGrayscale(src)
  const w = gray.width
  const h = gray.height
  const d = gray.data
  const gx = new Float32Array(w * h)
  const gy = new Float32Array(w * h)
  for (let y = 0; y < h; y++) {
    const y1 = clampIndex(y + 1, h)
    for (let x = 0; x < w; x++) {
      const x1 = clampIndex(x + 1, w)
      const i00 = (y * w + x) * 4
      const i10 = (y * w + x1) * 4
      const i01 = (y1 * w + x) * 4
      const i11 = (y1 * w + x1) * 4
      const p = y * w + x
      gx[p] = d[i11] - d[i00]
      gy[p] = d[i01] - d[i10]
    }
  }
  return finishGradient(w, h, gx, gy)
}

/** Sobel 算子：差分核 × 平滑核 [[1],[2],[1]]，抑制噪声的同时求梯度 */
export function gradientSobel(src: ImageData): GradientResult {
  return gradientWithKernels(src, SOBEL_X, SOBEL_Y, 3)
}

/** Prewitt 算子：与 Sobel 结构相同，平滑系数为 1，计算更简单但对噪声更敏感 */
export function gradientPrewitt(src: ImageData): GradientResult {
  return gradientWithKernels(src, PREWITT_X, PREWITT_Y, 3)
}

/** 拉普拉斯二阶算子（4 邻域）：取绝对值并按最大值归一化显示 */
export function laplaceEdge(src: ImageData): ImageData {
  const gray = toGrayscale(src)
  const w = gray.width
  const h = gray.height
  const d = gray.data
  const raw = new Float32Array(w * h)
  let max = 0
  for (let y = 0; y < h; y++) {
    const yu = clampIndex(y - 1, h)
    const yd = clampIndex(y + 1, h)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4
      const xl = clampIndex(x - 1, w)
      const xr = clampIndex(x + 1, w)
      // ∇² = 4·f(x,y) − 上 − 下 − 左 − 右（等价于 LAPLACE_4 核取负）
      const lap = 4 * d[i] - d[(yu * w + x) * 4] - d[(yd * w + x) * 4] - d[(y * w + xl) * 4] - d[(y * w + xr) * 4]
      const v = Math.abs(lap)
      raw[y * w + x] = v
      if (v > max) max = v
    }
  }
  const out = new ImageData(w, h)
  const scale = max > 0 ? 255 / max : 1
  for (let p = 0, i = 0; p < w * h; p++, i += 4) {
    const v = raw[p] * scale
    out.data[i] = out.data[i + 1] = out.data[i + 2] = v
    out.data[i + 3] = 255
  }
  return out
}

/** Float32 数组取绝对值后按最大值归一化为 0-255 灰度图（Gx/Gy 可视化用） */
export function absFloatToImageData(arr: Float32Array, w: number, h: number): ImageData {
  let max = 0
  for (let p = 0; p < arr.length; p++) {
    const v = Math.abs(arr[p])
    if (v > max) max = v
  }
  const scale = max > 0 ? 255 / max : 1
  const out = new ImageData(w, h)
  for (let p = 0, i = 0; p < arr.length; p++, i += 4) {
    const v = arr[p] * scale
    out.data[i] = out.data[i + 1] = out.data[i + 2] = v
    out.data[i + 3] = 255
  }
  return out
}

/** 幅值二值化：≥ threshold 判为边缘（255），否则为背景（0） */
export function thresholdMagnitude(mag: ImageData, threshold: number): ImageData {
  const out = new ImageData(mag.width, mag.height)
  const d = mag.data
  const o = out.data
  for (let i = 0; i < d.length; i += 4) {
    const v = d[i] >= threshold ? 255 : 0
    o[i] = o[i + 1] = o[i + 2] = v
    o[i + 3] = 255
  }
  return out
}

/** 梯度方向可视化：色相编码方向（0-360°），明度编码幅值强度 */
export function directionHueImage(angle: Float32Array, magArr: Float32Array, w: number, h: number): ImageData {
  let max = 0
  for (let p = 0; p < magArr.length; p++) {
    const v = Math.abs(magArr[p])
    if (v > max) max = v
  }
  const scale = max > 0 ? 1 / max : 1
  const out = new ImageData(w, h)
  for (let p = 0, i = 0; p < w * h; p++, i += 4) {
    const deg = ((angle[p] * 180) / Math.PI + 360) % 360
    const v = magArr[p] * scale
    const [r, g, b] = hsvToRgbSingle(deg, 1, 0.15 + 0.85 * v)
    out.data[i] = r
    out.data[i + 1] = g
    out.data[i + 2] = b
    out.data[i + 3] = 255
  }
  return out
}

/** Canny 四步中间结果 */
export interface CannySteps {
  /** ① 高斯平滑 */
  smooth: ImageData
  /** ② 梯度幅值（0-255 归一化显示） */
  mag: ImageData
  /** 梯度方向（弧度），供方向可视化 */
  angle: Float32Array
  /** ③ 非极大值抑制后的幅值（细线） */
  nms: ImageData
  /** ④ 双阈值 + 滞后连接的最终二值边缘 */
  result: ImageData
}

/** NMS：梯度方向量化到 4 个扇区，沿方向比较相邻像素，非局部极大值置 0 */
function nonMaxSuppress(w: number, h: number, mag: Float32Array, angle: Float32Array): Float32Array {
  const out = new Float32Array(w * h)
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const p = y * w + x
      const a = ((angle[p] * 180) / Math.PI + 360) % 180 // 方向对称，只取 0-180
      let n1: number
      let n2: number
      if (a < 22.5 || a >= 157.5) {
        // 0°：水平方向 → 比较左右
        n1 = y * w + (x - 1)
        n2 = y * w + (x + 1)
      } else if (a < 67.5) {
        // 45°：比较左上-右下
        n1 = (y - 1) * w + (x + 1)
        n2 = (y + 1) * w + (x - 1)
      } else if (a < 112.5) {
        // 90°：垂直方向 → 比较上下
        n1 = (y - 1) * w + x
        n2 = (y + 1) * w + x
      } else {
        // 135°：比较右上-左下
        n1 = (y - 1) * w + (x - 1)
        n2 = (y + 1) * w + (x + 1)
      }
      out[p] = mag[p] >= mag[n1] && mag[p] >= mag[n2] ? mag[p] : 0
    }
  }
  return out
}

/** 双阈值 + 滞后连接：≥high 为强边缘，low~high 且与强边缘 8 邻域连通者保留 */
function hysteresisConnect(w: number, h: number, nms: Float32Array, low: number, high: number): ImageData {
  const strong = new Uint8Array(w * h)
  const stack: number[] = []
  for (let p = 0; p < w * h; p++) {
    if (nms[p] >= high) {
      strong[p] = 1
      stack.push(p)
    }
  }
  // 8 邻域 BFS：弱边缘若与强边缘连通则升为强边缘
  while (stack.length) {
    const p = stack.pop()!
    const x = p % w
    const y = Math.floor(p / w)
    for (let dy = -1; dy <= 1; dy++) {
      const yy = y + dy
      if (yy < 0 || yy >= h) continue
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue
        const xx = x + dx
        if (xx < 0 || xx >= w) continue
        const q = yy * w + xx
        if (strong[q] === 0 && nms[q] >= low) {
          strong[q] = 1
          stack.push(q)
        }
      }
    }
  }
  const out = new ImageData(w, h)
  for (let p = 0, i = 0; p < w * h; p++, i += 4) {
    const v = strong[p] ? 255 : 0
    out.data[i] = out.data[i + 1] = out.data[i + 2] = v
    out.data[i + 3] = 255
  }
  return out
}

/**
 * Canny 边缘检测四步：
 * ① 高斯平滑去噪 → ② Sobel 梯度幅值与方向 → ③ 非极大值抑制细化边缘 → ④ 双阈值 + 滞后连接
 * 幅值先按整幅最大值归一化到 0-255，low/high 阈值因此也在 0-255 尺度上调节。
 */
export function canny(src: ImageData, sigma: number, low: number, high: number): CannySteps {
  const smooth = gaussianFilter(src, 5, sigma)
  const grad = gradientSobel(smooth)
  const w = src.width
  const h = src.height
  const magV = new Float32Array(w * h)
  for (let p = 0; p < w * h; p++) magV[p] = grad.mag.data[p * 4]
  const nmsV = nonMaxSuppress(w, h, magV, grad.angle)
  const nms = new ImageData(w, h)
  for (let p = 0, i = 0; p < w * h; p++, i += 4) {
    nms.data[i] = nms.data[i + 1] = nms.data[i + 2] = nmsV[p]
    nms.data[i + 3] = 255
  }
  const result = hysteresisConnect(w, h, nmsV, low, high)
  return { smooth, mag: grad.mag, angle: grad.angle, nms, result }
}

// ==================== 特征提取 ====================

/**
 * LBP（局部二值模式）：3×3 邻域与中心像素比较，≥ 中心记 1 否则 0，
 * 从左上角顺时针排列成 8 位二进制码（0-255），编码值直接作为灰度显示。
 */
export function lbpImage(src: ImageData): ImageData {
  const gray = toGrayscale(src)
  const w = gray.width
  const h = gray.height
  const d = gray.data
  const out = new ImageData(w, h)
  // 8 邻域偏移：左上起顺时针
  const offs = [
    [-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0],
  ]
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const c = d[(y * w + x) * 4]
      let code = 0
      for (let b = 0; b < 8; b++) {
        const xx = x + offs[b][0]
        const yy = y + offs[b][1]
        if (d[(yy * w + xx) * 4] >= c) code |= 1 << b
      }
      const i = (y * w + x) * 4
      out.data[i] = out.data[i + 1] = out.data[i + 2] = code
      out.data[i + 3] = 255
    }
  }
  return out
}

/** 均匀模式查找表：循环二进制串中 0→1 跳变次数 ≤ 2 的模式（58 种）按出现顺序编号 0-57，其余归入 58 */
export function makeLbpUniformLut(): Uint8Array {
  const lut = new Uint8Array(256)
  let next = 0
  for (let code = 0; code < 256; code++) {
    let transitions = 0
    for (let b = 0; b < 8; b++) {
      const cur = (code >> b) & 1
      const nxt = (code >> ((b + 1) % 8)) & 1
      if (cur !== nxt) transitions++
    }
    lut[code] = transitions <= 2 ? next++ : 58
  }
  return lut
}

/** LBP 直方图：raw 模式 256 bins；uniform 模式合并为 59 bins（58 种均匀模式 + 1 个非均匀桶） */
export function lbpHistogram(lbp: ImageData, uniform: boolean): number[] {
  const bins = new Array<number>(uniform ? 59 : 256).fill(0)
  const lut = uniform ? makeLbpUniformLut() : null
  const d = lbp.data
  for (let i = 0; i < d.length; i += 4) {
    const code = d[i]
    bins[lut ? lut[code] : code]++
  }
  return bins
}

/** 单个像素的 LBP 编码明细（窗口值、0/1 编码、二进制串、码值、是否均匀模式） */
export interface LbpDetail {
  win: number[]
  bits: number[]
  binStr: string
  value: number
  uniform: boolean
}

/** 计算指定像素的 LBP 编码明细 */
export function lbpAt(src: ImageData, x: number, y: number): LbpDetail {
  const gray = toGrayscale(src)
  const w = gray.width
  const h = gray.height
  const d = gray.data
  const offs = [
    [-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0],
  ]
  const c = d[(y * w + x) * 4]
  const bits: number[] = []
  let value = 0
  for (let b = 0; b < 8; b++) {
    const xx = clampIndex(x + offs[b][0], w)
    const yy = clampIndex(y + offs[b][1], h)
    const v = d[(yy * w + xx) * 4]
    bits.push(v >= c ? 1 : 0)
    if (v >= c) value |= 1 << b
  }
  let transitions = 0
  for (let b = 0; b < 8; b++) {
    if (bits[b] !== bits[(b + 1) % 8]) transitions++
  }
  // 窗口值（3×3 行优先，中心为第 4 个）
  const win: number[] = []
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      win.push(d[(clampIndex(y + dy, h) * w + clampIndex(x + dx, w)) * 4])
    }
  }
  return { win, bits, binStr: bits.join(''), value, uniform: transitions <= 2 }
}

/**
 * HOG 方向线可视化：背景为灰度图，每个 cell 中心画出 bins 个方向（0-180° 无符号梯度）
 * 的线段，线长与方向直方图幅值成正比（经典 HOG 可视化风格）。
 */
export function hogVisualize(src: ImageData, cellSize: number, bins: number): ImageData {
  const gray = toGrayscale(src)
  const w = gray.width
  const h = gray.height
  const grad = gradientSobel(gray)
  const cols = Math.max(1, Math.floor(w / cellSize))
  const rows = Math.max(1, Math.floor(h / cellSize))
  const hist = new Float32Array(cols * rows * bins)
  const magD = grad.mag.data
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = y * w + x
      let deg = (grad.angle[p] * 180) / Math.PI
      if (deg < 0) deg += 180
      const bin = Math.min(bins - 1, Math.floor(deg / (180 / bins)))
      const cx = Math.min(cols - 1, Math.floor(x / cellSize))
      const cy = Math.min(rows - 1, Math.floor(y / cellSize))
      hist[(cy * cols + cx) * bins + bin] += magD[p * 4]
    }
  }
  let maxV = 0
  for (let i = 0; i < hist.length; i++) {
    if (hist[i] > maxV) maxV = hist[i]
  }
  // 在灰度背景上画方向线
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')!
  ctx.putImageData(gray, 0, 0)
  ctx.lineWidth = 1
  for (let cy = 0; cy < rows; cy++) {
    for (let cx = 0; cx < cols; cx++) {
      const cx0 = cx * cellSize + cellSize / 2
      const cy0 = cy * cellSize + cellSize / 2
      for (let b = 0; b < bins; b++) {
        const v = hist[(cy * cols + cx) * bins + b] / maxV
        if (v < 0.02) continue
        const theta = (b * 180) / bins
        const rad = (theta * Math.PI) / 180
        const len = v * cellSize * 0.48
        const dx = (Math.cos(rad) * len) / 2
        const dy = (Math.sin(rad) * len) / 2
        ctx.strokeStyle = 'rgba(255, 70, 70, 0.9)'
        ctx.beginPath()
        ctx.moveTo(cx0 - dx, cy0 - dy)
        ctx.lineTo(cx0 + dx, cy0 + dy)
        ctx.stroke()
      }
    }
  }
  return ctx.getImageData(0, 0, w, h)
}

/** Harris 角点检测结果 */
export interface HarrisResult {
  /** 角点列表（按响应强度降序） */
  corners: { x: number; y: number; r: number }[]
  /** R 响应图（正值归一化到 0-255 显示，负值显示为 0） */
  response: ImageData
}

/**
 * Harris 角点检测：
 * ① Sobel 求 Ix、Iy → ② 窗口内高斯加权累积二阶矩矩阵 M = [ΣIx² ΣIxIy; ΣIxIy ΣIy²]
 * → ③ 角点响应 R = detM − k·(traceM)² → ④ 阈值 + 局部极大值抑制
 * threshold 作用于归一化到 0-255 的 R 值。
 */
export function harrisCorners(src: ImageData, k: number, threshold: number, winSize: number): HarrisResult {
  const gray = toGrayscale(src)
  const w = gray.width
  const h = gray.height
  const grad = gradientSobel(gray)
  const half = Math.floor(winSize / 2)
  const R = new Float32Array(w * h)
  let maxR = 0
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sxx = 0
      let syy = 0
      let sxy = 0
      for (let dy = -half; dy <= half; dy++) {
        const yy = clampIndex(y + dy, h)
        for (let dx = -half; dx <= half; dx++) {
          const xx = clampIndex(x + dx, w)
          const p = yy * w + xx
          const ix = grad.gx[p]
          const iy = grad.gy[p]
          sxx += ix * ix
          syy += iy * iy
          sxy += ix * iy
        }
      }
      const det = sxx * syy - sxy * sxy
      const trace = sxx + syy
      const r = det - k * trace * trace
      R[y * w + x] = r
      if (r > maxR) maxR = r
    }
  }
  const scale = maxR > 0 ? 255 / maxR : 1
  const response = new ImageData(w, h)
  const corners: { x: number; y: number; r: number }[] = []
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const p = y * w + x
      const v = R[p]
      const vn = v > 0 ? v * scale : 0
      response.data[p * 4] = response.data[p * 4 + 1] = response.data[p * 4 + 2] = vn
      response.data[p * 4 + 3] = 255
      if (vn < threshold) continue
      // 3×3 局部极大值检查
      let isMax = true
      for (let dy = -1; dy <= 1 && isMax; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (R[(y + dy) * w + (x + dx)] > v) {
            isMax = false
            break
          }
        }
      }
      if (isMax) corners.push({ x, y, r: v })
    }
  }
  // 按响应排序 + 最小间距抑制 + 数量上限
  corners.sort((a, b) => b.r - a.r)
  const picked: { x: number; y: number; r: number }[] = []
  for (const c of corners) {
    let far = true
    for (const p2 of picked) {
      if (Math.hypot(p2.x - c.x, p2.y - c.y) < 12) {
        far = false
        break
      }
    }
    if (far) picked.push(c)
    if (picked.length >= 500) break
  }
  return { corners: picked, response }
}

/** 在原图上标记角点（红色小菱形） */
export function markCorners(src: ImageData, corners: { x: number; y: number }[]): ImageData {
  const out = cloneImageData(src)
  const w = src.width
  const h = src.height
  for (const c of corners) {
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        if (Math.abs(dx) + Math.abs(dy) > 3) continue
        const xx = c.x + dx
        const yy = c.y + dy
        if (xx < 0 || xx >= w || yy < 0 || yy >= h) continue
        const i = (yy * w + xx) * 4
        out.data[i] = 255
        out.data[i + 1] = 40
        out.data[i + 2] = 40
      }
    }
  }
  return out
}

/** 匹配结果：a/b 为左右图关键点下标 */
export interface MatchPair {
  a: number
  b: number
  /** 描述子距离（越小越相似） */
  dist: number
}

/** 特征点匹配结果 */
export interface MatchResult {
  /** 匹配点对 */
  matches: MatchPair[]
  /** 左图关键点 */
  leftPts: { x: number; y: number }[]
  /** 右图关键点 */
  rightPts: { x: number; y: number }[]
  /** 拼接可视化图（左右并排 + 绿色匹配连线） */
  visual: ImageData
}

/** 像素级画线（Bresenham） */
function drawLine(img: ImageData, x0: number, y0: number, x1: number, y1: number, color: [number, number, number]) {
  const w = img.width
  const h = img.height
  const d = img.data
  const dx = Math.abs(x1 - x0)
  const dy = Math.abs(y1 - y0)
  const sx = x0 < x1 ? 1 : -1
  const sy = y0 < y1 ? 1 : -1
  let err = dx - dy
  let x = x0
  let y = y0
  for (;;) {
    if (x >= 0 && x < w && y >= 0 && y < h) {
      const i = (y * w + x) * 4
      d[i] = color[0]
      d[i + 1] = color[1]
      d[i + 2] = color[2]
    }
    if (x === x1 && y === y1) break
    const e2 = 2 * err
    if (e2 > -dy) {
      err -= dy
      x += sx
    }
    if (e2 < dx) {
      err += dx
      y += sy
    }
  }
}

/**
 * 简化版特征点匹配（演示 SIFT 匹配思想）：
 * ① Harris 角点取 top N 作为关键点（间距抑制）
 * ② 描述子：关键点周围 16×16 灰度 patch 减均值除标准差（照明不变）
 * ③ 最近邻 + Lowe 比值测试（d1/d2 < ratioThreshold 才保留）
 * ④ 左右图并排合成，绿色连线显示匹配
 * 注：patch 描述子未做旋转归一化，预置图像对为平移/缩放变换；完整 SIFT 见过程 Tab。
 */
export function matchKeypoints(
  left: ImageData,
  right: ImageData,
  maxPoints: number,
  ratioThreshold: number,
): MatchResult {
  const lg = toGrayscale(left)
  const rg = toGrayscale(right)
  const pickPoints = (img: ImageData): { x: number; y: number }[] => {
    const res = harrisCorners(img, 0.04, 8, 3)
    const pts: { x: number; y: number }[] = []
    const PATCH = 16
    const half = PATCH / 2
    for (const c of res.corners) {
      if (c.x < half || c.x >= img.width - half || c.y < half || c.y >= img.height - half) continue
      pts.push({ x: c.x, y: c.y })
      if (pts.length >= maxPoints) break
    }
    return pts
  }
  // patch 描述子：16×16 归一化
  const describe = (gray: ImageData, pts: { x: number; y: number }[]): Float32Array[] => {
    const w = gray.width
    const d = gray.data
    const PATCH = 16
    const half = PATCH / 2
    const descs: Float32Array[] = []
    for (const p of pts) {
      const vec = new Float32Array(PATCH * PATCH)
      let mean = 0
      for (let dy = 0; dy < PATCH; dy++) {
        for (let dx = 0; dx < PATCH; dx++) {
          const v = d[((p.y - half + dy) * w + (p.x - half + dx)) * 4]
          vec[dy * PATCH + dx] = v
          mean += v
        }
      }
      mean /= PATCH * PATCH
      let std = 0
      for (let i = 0; i < vec.length; i++) {
        const v = vec[i] - mean
        vec[i] = v
        std += v * v
      }
      std = Math.sqrt(std / vec.length)
      if (std > 1e-6) {
        for (let i = 0; i < vec.length; i++) vec[i] /= std
      }
      descs.push(vec)
    }
    return descs
  }
  const leftPts = pickPoints(left)
  const rightPts = pickPoints(right)
  const lDesc = describe(lg, leftPts)
  const rDesc = describe(rg, rightPts)
  // 暴力最近邻 + 比值测试
  const matches: MatchPair[] = []
  const dist2 = (a: Float32Array, b: Float32Array): number => {
    let s = 0
    for (let i = 0; i < a.length; i++) {
      const v = a[i] - b[i]
      s += v * v
    }
    return s
  }
  for (let a = 0; a < leftPts.length; a++) {
    let d1 = Infinity
    let d2 = Infinity
    let best = -1
    for (let b = 0; b < rightPts.length; b++) {
      const dd = dist2(lDesc[a], rDesc[b])
      if (dd < d1) {
        d2 = d1
        d1 = dd
        best = b
      } else if (dd < d2) {
        d2 = dd
      }
    }
    if (best >= 0 && d2 > 1e-9 && Math.sqrt(d1 / d2) < ratioThreshold) {
      matches.push({ a, b: best, dist: Math.sqrt(d1) })
    }
  }
  matches.sort((m1, m2) => m1.dist - m2.dist)
  // 拼接可视化
  const gap = 24
  const vw = left.width + gap + right.width
  const vh = Math.max(left.height, right.height)
  const visual = new ImageData(vw, vh)
  const vd = visual.data
  for (let y = 0; y < left.height; y++) {
    for (let x = 0; x < left.width; x++) {
      const si = (y * left.width + x) * 4
      const di = (y * vw + x) * 4
      vd[di] = left.data[si]
      vd[di + 1] = left.data[si + 1]
      vd[di + 2] = left.data[si + 2]
      vd[di + 3] = 255
    }
  }
  const rx0 = left.width + gap
  for (let y = 0; y < right.height; y++) {
    for (let x = 0; x < right.width; x++) {
      const si = (y * right.width + x) * 4
      const di = (y * vw + (rx0 + x)) * 4
      vd[di] = right.data[si]
      vd[di + 1] = right.data[si + 1]
      vd[di + 2] = right.data[si + 2]
      vd[di + 3] = 255
    }
  }
  for (const m of matches) {
    const pa = leftPts[m.a]
    const pb = rightPts[m.b]
    drawLine(visual, pa.x, pa.y, rx0 + pb.x, pb.y, [16, 185, 129])
  }
  // 端点红色标记
  const mark = (x: number, y: number) => {
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        if (Math.abs(dx) + Math.abs(dy) > 2) continue
        const xx = x + dx
        const yy = y + dy
        if (xx < 0 || xx >= vw || yy < 0 || yy >= vh) continue
        const i = (yy * vw + xx) * 4
        vd[i] = 255
        vd[i + 1] = 60
        vd[i + 2] = 60
      }
    }
  }
  for (const m of matches) {
    const pa = leftPts[m.a]
    const pb = rightPts[m.b]
    mark(pa.x, pa.y)
    mark(rx0 + pb.x, pb.y)
  }
  return { matches, leftPts, rightPts, visual }
}
