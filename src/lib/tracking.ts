/**
 * 目标跟踪库（浏览器实现，纯数组 API，可在 Node 环境测试）
 * 传统路线两件套：
 *  1. Harris 角点检测：结构张量角点响应 + 非极大值抑制
 *  2. Lucas-Kanade 稀疏光流：局部窗口亮度恒定约束的最小二乘解（2×2 方程组）
 *  3. NCC 模板匹配：零均值归一化互相关 + 积分图加速窗口统计 + 由粗到精搜索
 * 配套合成运动序列：静态纹理背景 + 棋盘纹理目标沿已知路径平移（含 GT 轨迹）
 */

// ==================== 工具 ====================

/** mulberry32：可复现随机数生成器 */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** 平滑值噪声场：格点随机值 + smootherstep 双线性插值，取值 [-1,1] */
export function makeValueNoise(seed: number, w: number, h: number, cell: number): (x: number, y: number) => number {
  const rnd = seededRandom(seed)
  const gw = Math.ceil(w / cell) + 2
  const gh = Math.ceil(h / cell) + 2
  const grid = new Float32Array(gw * gh)
  for (let i = 0; i < grid.length; i++) grid[i] = rnd() * 2 - 1
  return (x: number, y: number): number => {
    const fx = x / cell
    const fy = y / cell
    let x0 = Math.floor(fx)
    let y0 = Math.floor(fy)
    x0 = Math.max(0, Math.min(gw - 2, x0))
    y0 = Math.max(0, Math.min(gh - 2, y0))
    const tx = fx - x0
    const ty = fy - y0
    const g = (ix: number, iy: number) => grid[iy * gw + ix]
    const sx = tx * tx * (3 - 2 * tx)
    const sy = ty * ty * (3 - 2 * ty)
    const v0 = g(x0, y0) + (g(x0 + 1, y0) - g(x0, y0)) * sx
    const v1 = g(x0, y0 + 1) + (g(x0 + 1, y0 + 1) - g(x0, y0 + 1)) * sx
    return v0 + (v1 - v0) * sy
  }
}

// ==================== 1. 合成运动序列 ====================

export interface MotionSequence {
  w: number
  h: number
  frames: number
  /** 每帧灰度（索引 0..frames-1） */
  grays: Uint8ClampedArray[]
  /** 每帧目标框左上角 GT（已知运动路径） */
  gt: { x: number; y: number }[]
  /** 目标边长（像素） */
  tplSize: number
}

export interface MotionParams {
  w?: number
  h?: number
  frames?: number
  seed?: number
  /** 目标边长，默认 48 */
  tplSize?: number
  /** 目标每帧水平位移（px），默认 3（小位移保证光流线性化成立） */
  speed?: number
  /** 垂直正弦摆动幅度（px），默认 16 */
  amp?: number
  /** 正弦摆动频率（弧度/帧），默认 0.2 */
  freq?: number
  /** 传感器噪声幅度（±，灰度级），默认 8 */
  noise?: number
}

/**
 * 合成运动序列：静态平滑纹理背景 + 棋盘纹理目标沿已知路径平移。
 * 目标纹理为 8×8 棋盘格（角点丰富），背景为低频值噪声（角点稀少），
 * 天然适合演示「角点检测 → 光流跟踪」与「模板匹配」。
 */
export function genMotionSequence(p: MotionParams = {}): MotionSequence {
  const w = p.w ?? 320
  const h = p.h ?? 240
  const frames = p.frames ?? 30
  const tplSize = p.tplSize ?? 48
  const speed = p.speed ?? 3
  const amp = p.amp ?? 16
  const freq = p.freq ?? 0.2
  const noise = p.noise ?? 8
  const bgNoise = makeValueNoise(p.seed ?? 42, w, h, 36)
  const nRnd = seededRandom((p.seed ?? 42) ^ 0x9e3779b9)
  // 静态背景：值噪声映射到 100..160（低对比、少角点）
  const bg = new Uint8ClampedArray(w * h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      bg[y * w + x] = 130 + bgNoise(x, y) * 30
    }
  }
  // GT 轨迹：水平匀速 + 垂直正弦摆动
  const x0 = 70
  const y0 = h / 2 - 20
  const gt: { x: number; y: number }[] = []
  for (let t = 0; t < frames; t++) {
    gt.push({ x: Math.round(x0 + speed * t), y: Math.round(y0 + amp * Math.sin(freq * t)) })
  }
  const cell = 8
  const c1 = 70
  const c2 = 200
  const grays: Uint8ClampedArray[] = []
  for (let t = 0; t < frames; t++) {
    const frame = Uint8ClampedArray.from(bg)
    const ox = gt[t].x
    const oy = gt[t].y
    for (let y = 0; y < tplSize; y++) {
      const row = (oy + y) * w + ox
      const gy = ((y / cell) | 0) % 2
      for (let x = 0; x < tplSize; x++) {
        const gx = ((x / cell) | 0) % 2
        frame[row + x] = gy === gx ? c1 : c2
      }
    }
    for (let i = 0; i < w * h; i++) {
      const v = frame[i] + (nRnd() * 2 - 1) * noise
      frame[i] = v < 0 ? 0 : v > 255 ? 255 : v
    }
    grays.push(frame)
  }
  return { w, h, frames, grays, gt, tplSize }
}

// ==================== 2. Harris 角点 ====================

export interface Point {
  x: number
  y: number
  /** 角点响应强度 */
  strength: number
}

/**
 * Harris 角点检测：Sobel 梯度 → 结构张量 M = Σ[Ix² IxIy; IxIy Iy²]（3×3 窗求和）
 * 响应 R = det(M) − k·trace(M)²，7×7 窗口非极大值抑制，按强度取前 max 个。
 */
export function harrisPoints(
  gray: Uint8ClampedArray,
  w: number,
  h: number,
  opts: { max?: number; k?: number; thrRel?: number } = {},
): Point[] {
  const max = opts.max ?? 120
  const k = opts.k ?? 0.04
  const thrRel = opts.thrRel ?? 0.01
  const src = blur3x3(gray, w, h)
  const gx = new Float32Array(w * h)
  const gy = new Float32Array(w * h)
  for (let y = 1; y < h - 1; y++) {
    const row = y * w
    for (let x = 1; x < w - 1; x++) {
      gx[row + x] = (src[row + x + 1] - src[row + x - 1]) * 0.5
      gy[row + x] = (src[row + w + x] - src[row - w + x]) * 0.5
    }
  }
  const resp = new Float32Array(w * h)
  let maxR = 0
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      let a = 0
      let b = 0
      let c = 0
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const ix = gx[(y + dy) * w + x + dx]
          const iy = gy[(y + dy) * w + x + dx]
          a += ix * ix
          b += ix * iy
          c += iy * iy
        }
      }
      const r = a * c - b * b - k * (a + c) * (a + c)
      resp[y * w + x] = r
      if (r > maxR) maxR = r
    }
  }
  const thr = maxR * thrRel
  const pts: Point[] = []
  for (let y = 3; y < h - 3; y++) {
    for (let x = 3; x < w - 3; x++) {
      const r = resp[y * w + x]
      if (r < thr) continue
      // 7×7 非极大值抑制
      let isMax = true
      for (let dy = -3; dy <= 3 && isMax; dy++) {
        for (let dx = -3; dx <= 3; dx++) {
          if (dx === 0 && dy === 0) continue
          if (resp[(y + dy) * w + x + dx] > r) {
            isMax = false
            break
          }
        }
      }
      if (isMax) pts.push({ x, y, strength: r })
    }
  }
  pts.sort((a, b) => b.strength - a.strength)
  return pts.slice(0, max)
}

// ==================== 3. Lucas-Kanade 稀疏光流 ====================

export interface FlowPoint extends Point {
  /** 本帧位移（prev → next） */
  u: number
  v: number
}

/** 双线性采样（越界返回 -1） */
function bilinear(gray: Uint8ClampedArray, w: number, h: number, x: number, y: number): number {
  if (x < 0 || y < 0 || x > w - 1 || y > h - 1) return -1
  const x0 = Math.floor(x)
  const y0 = Math.floor(y)
  const tx = x - x0
  const ty = y - y0
  const x1 = Math.min(x0 + 1, w - 1)
  const y1 = Math.min(y0 + 1, h - 1)
  const a = gray[y0 * w + x0]
  const b = gray[y0 * w + x1]
  const c = gray[y1 * w + x0]
  const d = gray[y1 * w + x1]
  return a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty
}

/** 3×3 均值模糊 ×2 次（近似高斯 σ≈1）：让梯度在多像素上延展，光流线性化才成立 */
function blur3x3(gray: Uint8ClampedArray, w: number, h: number): Uint8ClampedArray<ArrayBufferLike> {
  let a: Uint8ClampedArray<ArrayBufferLike> = gray
  let b: Uint8ClampedArray<ArrayBufferLike> = new Uint8ClampedArray(w * h)
  for (let pass = 0; pass < 2; pass++) {
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const p = y * w + x
        b[p] =
          (a[p - w - 1] + a[p - w] + a[p - w + 1] + a[p - 1] + a[p] + a[p + 1] + a[p + w - 1] + a[p + w] + a[p + w + 1]) /
          9
      }
    }
    const t = a
    a = b
    b = t
  }
  return a
}

/**
 * Lucas-Kanade 稀疏光流：对每个角点在其 (2·win+1)² 窗口内做亮度恒定约束
 * Ix·u + Iy·v = −It 的最小二乘拟合（2×2 正规方程 + 2 次迭代细化）。
 * 返回成功求解的点（位移过大或方程退化的点被剔除）。
 */
export function lucasKanade(
  prev: Uint8ClampedArray,
  next: Uint8ClampedArray,
  w: number,
  h: number,
  pts: Point[],
  win = 2,
  iters = 2,
  maxDisp = 40,
): FlowPoint[] {
  const srcPrev = blur3x3(prev, w, h)
  const srcNext = blur3x3(next, w, h)
  const gx = new Float32Array(w * h)
  const gy = new Float32Array(w * h)
  for (let y = 1; y < h - 1; y++) {
    const row = y * w
    for (let x = 1; x < w - 1; x++) {
      gx[row + x] = (srcPrev[row + x + 1] - srcPrev[row + x - 1]) * 0.5
      gy[row + x] = (srcPrev[row + w + x] - srcPrev[row - w + x]) * 0.5
    }
  }
  const out: FlowPoint[] = []
  for (const p of pts) {
    // 窗口中心取整（点坐标可为亚像素，但梯度/数组索引必须是整数）
    const px = Math.round(p.x)
    const py = Math.round(p.y)
    let cu = 0
    let cv = 0
    let ok = true
    for (let it = 0; it < iters; it++) {
      let a11 = 0
      let a12 = 0
      let a22 = 0
      let b1 = 0
      let b2 = 0
      for (let dy = -win; dy <= win; dy++) {
        for (let dx = -win; dx <= win; dx++) {
          const sx = px + dx
          const sy = py + dy
          if (sx < 1 || sy < 1 || sx >= w - 1 || sy >= h - 1) {
            ok = false
            break
          }
          const ix = gx[sy * w + sx]
          const iy = gy[sy * w + sx]
          const nv = bilinear(srcNext, w, h, sx + cu, sy + cv)
          if (nv < 0) {
            ok = false
            break
          }
          const dt = srcPrev[sy * w + sx] - nv
          a11 += ix * ix
          a12 += ix * iy
          a22 += iy * iy
          b1 += ix * dt
          b2 += iy * dt
        }
        if (!ok) break
      }
      if (!ok) break
      const det = a11 * a22 - a12 * a12
      if (Math.abs(det) < 1e-6) {
        ok = false
        break
      }
      const du = (a22 * b1 - a12 * b2) / det
      const dv = (a11 * b2 - a12 * b1) / det
      cu += du
      cv += dv
    }
    if (ok && Math.abs(cu) <= maxDisp && Math.abs(cv) <= maxDisp) {
      // 返回点的「新位置」（原位置 + 位移），供逐帧接力跟踪
      out.push({ x: p.x + cu, y: p.y + cv, u: cu, v: cv, strength: p.strength })
    }
  }
  return out
}

// ==================== 4. NCC 模板匹配 ====================

export interface TemplateMatch {
  /** 最佳匹配位置（模板左上角，原图坐标） */
  x: number
  y: number
  /** 零均值归一化互相关分数 [-1,1] */
  score: number
  /** 粗层响应图（下采样 2 倍网格上的 NCC，用于展示，尺寸 rw×rh） */
  response: Float32Array
  rw: number
  rh: number
}

/** 2×2 均值下采样 */
function downsample2(gray: Uint8ClampedArray, w: number, h: number): { data: Uint8ClampedArray; w: number; h: number } {
  const w2 = w >> 1
  const h2 = h >> 1
  const out = new Uint8ClampedArray(w2 * h2)
  for (let y = 0; y < h2; y++) {
    for (let x = 0; x < w2; x++) {
      const p = (y * 2) * w + x * 2
      out[y * w2 + x] = (gray[p] + gray[p + 1] + gray[p + w] + gray[p + w + 1]) >> 2
    }
  }
  return { data: out, w: w2, h: h2 }
}

/** 积分图（f 与 f² 两张），窗口均值/方差 O(1) 查询 */
function integralPair(gray: Uint8ClampedArray, w: number, h: number): { s: Float64Array; sq: Float64Array; iw: number } {
  const iw = w + 1
  const s = new Float64Array(iw * (h + 1))
  const sq = new Float64Array(iw * (h + 1))
  for (let y = 0; y < h; y++) {
    let rs = 0
    let rsq = 0
    const rowOff = (y + 1) * iw
    const row = y * w
    for (let x = 0; x < w; x++) {
      const v = gray[row + x]
      rs += v
      rsq += v * v
      s[rowOff + x + 1] = s[rowOff - iw + x + 1] + rs
      sq[rowOff + x + 1] = sq[rowOff - iw + x + 1] + rsq
    }
  }
  return { s, sq, iw }
}

/** 零均值 NCC：num = Σ(f·g) − n·f̄·ḡ，den = sqrt((Σf²−n·f̄²)(Σg²−n·ḡ²)) */
function nccAt(
  gray: Uint8ClampedArray,
  w: number,
  gx0: number,
  gy0: number,
  tpl: Uint8ClampedArray,
  tw: number,
  th: number,
  tplSq: number,
  tplMean: number,
  n: number,
  s: Float64Array,
  sq: Float64Array,
  iw: number,
): number {
  // 窗口均值/方差用积分图 O(1) 查
  const winSum = s[(gy0 + th) * iw + gx0 + tw] - s[gy0 * iw + gx0 + tw] - s[(gy0 + th) * iw + gx0] + s[gy0 * iw + gx0]
  const winSq = sq[(gy0 + th) * iw + gx0 + tw] - sq[gy0 * iw + gx0 + tw] - sq[(gy0 + th) * iw + gx0] + sq[gy0 * iw + gx0]
  const winMean = winSum / n
  let fg = 0
  for (let ty = 0; ty < th; ty++) {
    const row = (gy0 + ty) * w + gx0
    const trow = ty * tw
    for (let tx = 0; tx < tw; tx++) {
      fg += gray[row + tx] * tpl[trow + tx]
    }
  }
  const num = fg - n * tplMean * winMean
  const den = Math.sqrt(Math.max(0, tplSq - n * tplMean * tplMean) * Math.max(0, winSq - n * winMean * winMean))
  return den < 1e-9 ? -1 : num / den
}

/**
 * NCC 模板匹配（由粗到精 + 积分图加速）：
 * 1) 图像与模板 2×2 下采样，在粗层全搜索区求 NCC（窗口均值/方差经积分图 O(1) 查询），
 *    记录响应图与得分最高的 3 个候选；
 * 2) 每个候选在原图 ±6px 邻域内逐像素精搜，取全局最高分。
 * 搜索区为以 (cx,cy) 为中心、向外扩 radius 的矩形。
 */
export function trackTemplate(
  gray: Uint8ClampedArray,
  w: number,
  h: number,
  tpl: Uint8ClampedArray,
  tw: number,
  th: number,
  cx: number,
  cy: number,
  radius: number,
): TemplateMatch {
  // 模板统计量（常数，只算一次）
  const n = tw * th
  let tplSum = 0
  let tplSq = 0
  for (let i = 0; i < n; i++) {
    tplSum += tpl[i]
    tplSq += tpl[i] * tpl[i]
  }
  const tplMean = tplSum / n
  // 搜索区（原图坐标，含整块模板范围）
  const x0 = Math.max(0, cx - radius)
  const y0 = Math.max(0, cy - radius)
  const x1 = Math.min(w - tw, cx + radius)
  const y1 = Math.min(h - th, cy + radius)
  // 粗层
  const coarse = downsample2(gray, w, h)
  const ctpl = downsample2(tpl, tw, th)
  const cw = coarse.w
  const ch = coarse.h
  const ctw = ctpl.w
  const cth = ctpl.h
  const cn = ctw * cth
  let ctplSum = 0
  let ctplSq = 0
  for (let i = 0; i < cn; i++) {
    ctplSum += ctpl.data[i]
    ctplSq += ctpl.data[i] * ctpl.data[i]
  }
  const ctplMean = ctplSum / cn
  const ints = integralPair(coarse.data, cw, ch)
  const cxs = Math.max(0, (x0 >> 1) - 1)
  const cys = Math.max(0, (y0 >> 1) - 1)
  const cxe = Math.min(cw - ctw, (x1 >> 1) + 1)
  const cye = Math.min(ch - cth, (y1 >> 1) + 1)
  const rw = cxe - cxs + 1
  const rh = cye - cys + 1
  const response = new Float32Array(rw * rh)
  const candidates: { cx: number; cy: number; score: number }[] = []
  for (let cyy = cys; cyy <= cye; cyy++) {
    for (let cxx = cxs; cxx <= cxe; cxx++) {
      const score = nccAt(coarse.data, cw, cxx, cyy, ctpl.data, ctw, cth, ctplSq, ctplMean, cn, ints.s, ints.sq, ints.iw)
      response[(cyy - cys) * rw + cxx - cxs] = score
      candidates.push({ cx: cxx * 2, cy: cyy * 2, score })
    }
  }
  candidates.sort((a, b) => b.score - a.score)
  // 原图精搜：前 3 个粗候选的 ±6px 邻域
  const intsFull = integralPair(gray, w, h)
  let best = { x: x0, y: y0, score: -2 }
  for (const c of candidates.slice(0, 3)) {
    const fx0 = Math.max(x0, c.cx - 6)
    const fy0 = Math.max(y0, c.cy - 6)
    const fx1 = Math.min(x1, c.cx + 6)
    const fy1 = Math.min(y1, c.cy + 6)
    for (let fy = fy0; fy <= fy1; fy++) {
      for (let fx = fx0; fx <= fx1; fx++) {
        const score = nccAt(gray, w, fx, fy, tpl, tw, th, tplSq, tplMean, n, intsFull.s, intsFull.sq, intsFull.iw)
        if (score > best.score) best = { x: fx, y: fy, score }
      }
    }
  }
  return { x: best.x, y: best.y, score: best.score, response, rw, rh }
}

// ==================== 展示辅助 ====================

/** 灰度数组 → RGBA ImageData（页面显示用，Node 测试环境不调用） */
export function grayToImageData(gray: Uint8ClampedArray, w: number, h: number): ImageData {
  const id = new ImageData(w, h)
  const d = id.data
  for (let i = 0; i < gray.length; i++) {
    const v = gray[i]
    d[i * 4] = v
    d[i * 4 + 1] = v
    d[i * 4 + 2] = v
    d[i * 4 + 3] = 255
  }
  return id
}
