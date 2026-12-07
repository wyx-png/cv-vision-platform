/**
 * Viola-Jones 人脸检测（传统目标检测路线）浏览器实现
 * 核心三件套：
 *  1. 积分图（Integral Image）：O(1) 求任意矩形灰度和
 *  2. Haar 特征：黑白矩形区域差，5 种原型（两矩形×2、三矩形×2、四矩形×1）
 *  3. AdaBoost：每轮从特征池中挑出加权误差最小的弱分类器，组合成强分类器
 * 检测时滑窗 + 多尺度图像金字塔 + 提前拒绝（级联思想）+ NMS 合并
 */

// ==================== 积分图 ====================

/** 计算积分图：(w+1)×(h+1)，第 0 行第 0 列为 0 */
export function integralImage(gray: Uint8ClampedArray | Float64Array, w: number, h: number): Float64Array {
  const iw = w + 1
  const int = new Float64Array(iw * (h + 1))
  for (let y = 0; y < h; y++) {
    let rowSum = 0
    const rowOff = (y + 1) * iw
    for (let x = 0; x < w; x++) {
      rowSum += gray[y * w + x]
      int[rowOff + x + 1] = int[rowOff - iw + x + 1] + rowSum
    }
  }
  return int
}

/** 积分图上矩形 (x,y,w,h) 的灰度和：D - B - C + A */
export function rectSum(
  int: Float64Array,
  iw: number,
  x: number,
  y: number,
  w: number,
  h: number,
): number {
  const a = y * iw + x
  const b = y * iw + x + w
  const c = (y + h) * iw + x
  const d = (y + h) * iw + x + w
  return int[d] - int[b] - int[c] + int[a]
}

// ==================== Haar 特征 ====================

export interface HaarFeature {
  /** 0 左右两矩形 | 1 上下两矩形 | 2 水平三矩形 | 3 垂直三矩形 | 4 对角四矩形 */
  type: number
  x: number
  y: number
  w: number
  h: number
}

/** 特征值 = 白色矩形灰度和 − 黑色矩形灰度和（窗口内坐标，支持偏移 ox/oy） */
export function haarValueAt(
  int: Float64Array,
  iw: number,
  f: HaarFeature,
  ox: number,
  oy: number,
): number {
  const x = f.x + ox
  const y = f.y + oy
  switch (f.type) {
    case 0: {
      const hw = f.w >> 1
      return rectSum(int, iw, x, y, hw, f.h) - rectSum(int, iw, x + hw, y, hw, f.h)
    }
    case 1: {
      const hh = f.h >> 1
      return rectSum(int, iw, x, y, f.w, hh) - rectSum(int, iw, x, y + hh, f.w, hh)
    }
    case 2: {
      const tw = Math.floor(f.w / 3)
      return (
        rectSum(int, iw, x, y, tw, f.h) -
        rectSum(int, iw, x + tw, y, tw, f.h) +
        rectSum(int, iw, x + 2 * tw, y, f.w - 2 * tw, f.h)
      )
    }
    case 3: {
      const th = Math.floor(f.h / 3)
      return (
        rectSum(int, iw, x, y, f.w, th) -
        rectSum(int, iw, x, y + th, f.w, th) +
        rectSum(int, iw, x, y + 2 * th, f.w, f.h - 2 * th)
      )
    }
    default: {
      const hw = f.w >> 1
      const hh = f.h >> 1
      return (
        rectSum(int, iw, x, y, hw, hh) -
        rectSum(int, iw, x + hw, y, hw, hh) -
        rectSum(int, iw, x, y + hh, hw, hh) +
        rectSum(int, iw, x + hw, y + hh, hw, hh)
      )
    }
  }
}

export function haarValue(int: Float64Array, iw: number, f: HaarFeature): number {
  return haarValueAt(int, iw, f, 0, 0)
}

/**
 * 特征的白面积 − 黑面积（像素数）：逐窗口 z-score 归一化时，
 * 归一化特征值 = (48/σ)·(原始特征值 − A·μ) + 128·A，其中 μ/σ 为窗口局部均值/标准差
 */
export function featureAreaDelta(f: HaarFeature): number {
  switch (f.type) {
    case 2: {
      const tw = Math.floor(f.w / 3)
      return (f.w - 2 * tw) * f.h
    }
    case 3: {
      const th = Math.floor(f.h / 3)
      return f.w * (f.h - 2 * th)
    }
    default:
      return 0
  }
}

/** 可复现的随机数生成器（mulberry32） */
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

/** 生成 Haar 特征池：5 种类型按尺寸约束随机采样 count 个 */
export function generateHaarPool(win: number, count: number, seed = 42): HaarFeature[] {
  const rnd = seededRandom(seed)
  const pool: HaarFeature[] = []
  const maxEven = Math.floor(win / 2)
  const maxThird = Math.floor(win / 3)
  while (pool.length < count) {
    const type = Math.floor(rnd() * 5)
    let w = 0
    let h = 0
    switch (type) {
      case 0:
        w = 2 * (1 + Math.floor(rnd() * maxEven))
        h = 2 + Math.floor(rnd() * (win - 1))
        break
      case 1:
        w = 2 + Math.floor(rnd() * (win - 1))
        h = 2 * (1 + Math.floor(rnd() * maxEven))
        break
      case 2:
        w = 3 * (1 + Math.floor(rnd() * maxThird))
        h = 2 + Math.floor(rnd() * (win - 1))
        break
      case 3:
        w = 2 + Math.floor(rnd() * (win - 1))
        h = 3 * (1 + Math.floor(rnd() * maxThird))
        break
      default:
        w = 2 * (1 + Math.floor(rnd() * maxEven))
        h = 2 * (1 + Math.floor(rnd() * maxEven))
        break
    }
    const x = Math.floor(rnd() * (win - w + 1))
    const y = Math.floor(rnd() * (win - h + 1))
    pool.push({ type, x, y, w, h })
  }
  return pool
}

// ==================== 样本工具 ====================

/** 从灰度图中抠出 (x,y,size,size) 方形块，最近邻缩放到 outSize×outSize */
export function cropGray(
  gray: Uint8ClampedArray,
  w: number,
  h: number,
  x: number,
  y: number,
  size: number,
  outSize: number,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(outSize * outSize)
  for (let j = 0; j < outSize; j++) {
    const sy = Math.min(h - 1, y + Math.floor((j * size) / outSize))
    for (let i = 0; i < outSize; i++) {
      const sx = Math.min(w - 1, x + Math.floor((i * size) / outSize))
      out[j * outSize + i] = gray[sy * w + sx]
    }
  }
  return out
}

/** 数据增强（8 种模式）：0 原样 1 镜像 2/3 平移 4/5 亮度 6/7 对比度 */
export function augmentGray(
  patch: Uint8ClampedArray,
  size: number,
  mode: number,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(size * size)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let sx = x
      if (mode === 1) sx = size - 1 - x
      else if (mode === 2) sx = Math.min(size - 1, x + 1)
      else if (mode === 3) sx = Math.max(0, x - 1)
      let v = patch[y * size + sx]
      if (mode === 4) v = Math.min(255, v + 25)
      else if (mode === 5) v = Math.max(0, v - 25)
      else if (mode === 6) v = Math.min(255, Math.round((v - 128) * 1.25 + 128))
      else if (mode === 7) v = Math.max(0, Math.round((v - 128) * 0.8 + 128))
      out[y * size + x] = v
    }
  }
  return out
}

/** 全局亮度归一化：减均值除标准差，映射到 128±48（近似光照归一化） */
export function normalizeGray(gray: Uint8ClampedArray): Uint8ClampedArray {
  let mean = 0
  for (let i = 0; i < gray.length; i++) mean += gray[i]
  mean /= gray.length
  let vari = 0
  for (let i = 0; i < gray.length; i++) {
    const d = gray[i] - mean
    vari += d * d
  }
  const std = Math.sqrt(vari / gray.length) || 1
  const out = new Uint8ClampedArray(gray.length)
  for (let i = 0; i < gray.length; i++) {
    const v = ((gray[i] - mean) / std) * 48 + 128
    out[i] = v < 0 ? 0 : v > 255 ? 255 : v
  }
  return out
}

// ==================== AdaBoost 训练 ====================

export interface TrainSample {
  integral: Float64Array
  /** 1 正样本（人脸） 0 负样本 */
  label: number
  weight: number
}

export interface Stump {
  feature: HaarFeature
  threshold: number
  /** 1: value>thr 判正；-1: value<thr 判正 */
  polarity: number
  alpha: number
}

export interface RoundInfo {
  round: number
  /** 本轮加权误差 */
  error: number
  /** 训练集累计准确率 */
  acc: number
  /** 本轮选中特征在池中的下标 */
  featureIdx: number
}

export interface TrainResult {
  stumps: Stump[]
  rounds: RoundInfo[]
  finalAcc: number
}

/**
 * AdaBoost 训练：每轮遍历特征池找加权误差最小的 (特征, 阈值, 极性) 弱分类器，
 * alpha = 0.5·ln((1−e)/e)，错分样本权重放大，组合成强分类器。
 * 特征值只与样本有关，预计算一次；排序索引也预计算，每轮仅 O(m·n) 扫描。
 */
export async function trainAdaBoost(
  samples: TrainSample[],
  pool: HaarFeature[],
  win: number,
  roundCount: number,
  onRound?: (r: RoundInfo) => Promise<void> | void,
  roundDelayMs = 60,
): Promise<TrainResult> {
  const n = samples.length
  const m = pool.length
  const iw = win + 1

  // 1) 预计算特征值矩阵 vals[f*n+s]（分片异步，保持 UI 响应）
  const vals = new Float32Array(m * n)
  for (let f = 0; f < m; f++) {
    const feat = pool[f]
    const off = f * n
    for (let s = 0; s < n; s++) {
      vals[off + s] = haarValue(samples[s].integral, iw, feat)
    }
    if ((f & 63) === 63) await new Promise((r) => setTimeout(r, 0))
  }

  // 2) 预计算每个特征下样本的升序排列
  const order = new Int32Array(m * n)
  for (let f = 0; f < m; f++) {
    const off = f * n
    const idx: number[] = new Array(n)
    for (let i = 0; i < n; i++) idx[i] = i
    idx.sort((a, b) => vals[off + a] - vals[off + b])
    for (let s = 0; s < n; s++) order[off + s] = idx[s]
    if ((f & 63) === 63) await new Promise((r) => setTimeout(r, 0))
  }

  // 3) 迭代训练
  // 初始权重由调用方给定（正负类各占一半质量）；每轮更新后归一化
  const weights = new Float64Array(n)
  for (let i = 0; i < n; i++) weights[i] = samples[i].weight
  const y = new Int8Array(n) // 真实标签 ±1
  for (let i = 0; i < n; i++) y[i] = samples[i].label === 1 ? 1 : -1
  const strong = new Float64Array(n)
  const stumps: Stump[] = []
  const rounds: RoundInfo[] = []

  for (let r = 0; r < roundCount; r++) {
    // 找最优弱分类器
    let bestF = -1
    let bestErr = Infinity
    let bestThr = 0
    let bestPol = 1
    for (let f = 0; f < m; f++) {
      const off = f * n
      // 极性 +1：上方（value>thr）判正；误差 = 下方正样本权重 + 上方负样本权重
      // 极性 −1：对称。用上下两侧正负权重前缀和 O(n) 扫描所有分割点
      let posAbove = 0
      let negAbove = 0
      for (let i = 0; i < n; i++) {
        const si = order[off + i]
        if (y[si] === 1) posAbove += weights[si]
        else negAbove += weights[si]
      }
      let posB = 0
      let negB = 0
      for (let k = -1; k < n; k++) {
        if (k >= 0) {
          const si = order[off + k]
          if (y[si] === 1) {
            posB += weights[si]
            posAbove -= weights[si]
          } else {
            negB += weights[si]
            negAbove -= weights[si]
          }
        }
        // 分割点 k：0..k 判负，k+1..n-1 判正（浮点累加误差钳位到 ≥0）
        const thr =
          k === -1
            ? -Infinity
            : k === n - 1
              ? Infinity
              : (vals[off + order[off + k]] + vals[off + order[off + k + 1]]) / 2
        const errP = Math.max(0, posB + negAbove)
        const errN = Math.max(0, negB + posAbove)
        if (errP < bestErr) {
          bestErr = errP
          bestF = f
          bestPol = 1
          bestThr = thr
        }
        if (errN < bestErr) {
          bestErr = errN
          bestF = f
          bestPol = -1
          bestThr = thr
        }
      }
    }

    const e = Math.min(Math.max(bestErr, 1e-6), 1 - 1e-6)
    const alpha = 0.5 * Math.log((1 - e) / e)
    stumps.push({ feature: pool[bestF], threshold: bestThr, polarity: bestPol, alpha })

    // 更新权重与强分类器累计输出，然后归一化
    let correct = 0
    const off = bestF * n
    for (let i = 0; i < n; i++) {
      const v = vals[off + i]
      const h = bestPol * (v > bestThr ? 1 : -1)
      strong[i] += alpha * h
      weights[i] *= Math.exp(-alpha * y[i] * h)
      if (strong[i] * y[i] > 0) correct++
    }
    let wsum = 0
    for (let i = 0; i < n; i++) wsum += weights[i]
    for (let i = 0; i < n; i++) weights[i] /= wsum
    const info: RoundInfo = { round: r + 1, error: bestErr, acc: correct / n, featureIdx: bestF }
    rounds.push(info)
    if (onRound) await onRound(info)
    if (roundDelayMs > 0) await new Promise((res) => setTimeout(res, roundDelayMs))
  }

  return { stumps, rounds, finalAcc: rounds[rounds.length - 1]?.acc ?? 0 }
}

// ==================== 检测 ====================

export interface DetBox {
  x: number
  y: number
  w: number
  h: number
  score: number
}

export interface WindowScan {
  wins: DetBox[]
  total: number
  rejected: number
}

/**
 * 滑窗检测：逐窗口累加 stump 的 alpha·h，
 * 若「当前和 + 剩余 stump 最大可能贡献」仍低于阈值 → 提前拒绝（级联思想）
 * int/intSq 分别为原图与平方图的积分图；每个窗口按局部 μ/σ 做 z-score 归一化
 * （与训练补丁的归一化一致），消除整图全局亮度/对比度差异的影响
 */
export function detectWindows(
  int: Float64Array,
  intSq: Float64Array,
  iw: number,
  imgW: number,
  imgH: number,
  stumps: Stump[],
  win: number,
  step: number,
  thr: number,
): WindowScan {
  const wins: DetBox[] = []
  const m = stumps.length
  const rest = new Float64Array(m + 1) // rest[i] = 第 i 个及之后 alpha 之和
  for (let i = m - 1; i >= 0; i--) rest[i] = rest[i + 1] + stumps[i].alpha
  const areaD = new Float64Array(m) // 各特征白面积 − 黑面积
  for (let i = 0; i < m; i++) areaD[i] = featureAreaDelta(stumps[i].feature)
  const N = win * win
  let total = 0
  let rejected = 0
  for (let y = 0; y + win <= imgH; y += step) {
    for (let x = 0; x + win <= imgW; x += step) {
      total++
      // 窗口局部归一化：z-score → 128±48（与训练补丁同分布）
      const mu = rectSum(int, iw, x, y, win, win) / N
      const sq = rectSum(intSq, iw, x, y, win, win) / N
      const sigma = Math.max(Math.sqrt(Math.max(sq - mu * mu, 0)), 1)
      const k = 48 / sigma
      let sum = 0
      let early = false
      for (let i = 0; i < m; i++) {
        const s = stumps[i]
        const raw = haarValueAt(int, iw, s.feature, x, y)
        const v = k * (raw - areaD[i] * mu) + 128 * areaD[i]
        sum += s.alpha * (s.polarity * (v > s.threshold ? 1 : -1))
        if (sum + rest[i + 1] < thr) {
          early = true
          break
        }
      }
      if (early) rejected++
      else if (sum >= thr) wins.push({ x, y, w: win, h: win, score: sum / Math.max(rest[0], 1e-9) })
    }
  }
  return { wins, total, rejected }
}

/** 最近邻缩放灰度图 */
export function resizeGrayNearest(
  gray: Uint8ClampedArray,
  w: number,
  h: number,
  nw: number,
  nh: number,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(nw * nh)
  for (let y = 0; y < nh; y++) {
    const sy = Math.min(h - 1, Math.floor((y * h) / nh))
    const rowOff = y * nw
    for (let x = 0; x < nw; x++) {
      out[rowOff + x] = gray[sy * w + Math.min(w - 1, Math.floor((x * w) / nw))]
    }
  }
  return out
}

/** 矩形框 IoU（xywh 表示） */
export function detBoxIoU(a: DetBox, b: DetBox): number {
  const ix = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x))
  const iy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y))
  const inter = ix * iy
  if (inter === 0) return 0
  const areaA = a.w * a.h
  const areaB = b.w * b.h
  return inter / (areaA + areaB - inter)
}

/** NMS：按得分降序保留，抑制与已保留框 IoU 超阈值的框，返回保留下标 */
export function nmsBoxes(boxes: DetBox[], iouThr: number): number[] {
  const order = Array.from({ length: boxes.length }, (_, i) => i).sort(
    (a, b) => boxes[b].score - boxes[a].score,
  )
  const keep: number[] = []
  for (const i of order) {
    let suppressed = false
    for (const k of keep) {
      if (detBoxIoU(boxes[i], boxes[k]) > iouThr) {
        suppressed = true
        break
      }
    }
    if (!suppressed) keep.push(i)
  }
  return keep
}

/**
 * 重叠框聚类（两阶段）：
 * 1) 剔除被其他框完全包含的框——多尺度滑窗会在人脸局部（眼鼻区）产生高分小窗，应被完整人脸框吸收；
 * 2) 剩余框按 IoU 聚类（并查集），每个簇保留得分最高的一个。
 * IoU 阈值建议 0.3：既能合并同目标的相邻尺度框（IoU≈0.5+），又不会把相邻目标桥接成一个大簇
 */
export function clusterBoxes(boxes: DetBox[], iouThr = 0.15): DetBox[] {
  const n = boxes.length
  if (n === 0) return []
  // 阶段 1：嵌套框剔除（O(n²)，检测框数量通常数百级）
  const contained = new Array<boolean>(n).fill(false)
  for (let i = 0; i < n; i++) {
    const a = boxes[i]
    for (let j = 0; j < n; j++) {
      if (i === j || contained[j]) continue
      const b = boxes[j]
      if (b.x >= a.x && b.y >= a.y && b.x + b.w <= a.x + a.w && b.y + b.h <= a.y + a.h) {
        contained[j] = true
      }
    }
  }
  const alive: DetBox[] = []
  for (let i = 0; i < n; i++) if (!contained[i]) alive.push(boxes[i])
  // 阶段 2：IoU 聚类，簇内保留最高分
  const m = alive.length
  if (m === 0) return []
  const parent = Array.from({ length: m }, (_, i) => i)
  const find = (i: number): number => {
    let r = i
    while (parent[r] !== r) r = parent[r]
    while (parent[i] !== i) {
      const p = parent[i]
      parent[i] = r
      i = p
    }
    return r
  }
  for (let i = 0; i < m; i++) {
    for (let j = i + 1; j < m; j++) {
      if (detBoxIoU(alive[i], alive[j]) > iouThr) {
        const ri = find(i)
        const rj = find(j)
        if (ri !== rj) parent[ri] = rj
      }
    }
  }
  const best = new Map<number, DetBox>()
  for (let i = 0; i < m; i++) {
    const r = find(i)
    const cur = best.get(r)
    if (!cur || alive[i].score > cur.score) best.set(r, alive[i])
  }
  return [...best.values()]
}

export interface ScaleStat {
  scale: number
  found: number
  total: number
  rejected: number
}

export interface MultiScaleOptions {
  /** 相邻尺度比，默认 1.25（图像金字塔） */
  scaleFactor?: number
  /** 最小尺度，默认 0.12 */
  minScale?: number
  /** 最大尺度（金字塔起点），默认 1；检测窗口边长 = 24/scale，限制范围可避免小尺度纹理误检 */
  maxScale?: number
  /** 滑窗步长，默认 2 */
  step?: number
  /** 阈值 = thrRatio × Σalpha，默认 0.3 */
  thrRatio?: number
  /** 输出框最小边长（原图像素），过滤标签条/纹理等小尺寸误检，默认 0 不过滤 */
  minBoxPx?: number
  onScale?: (scale: number, wins: DetBox[]) => Promise<void> | void
}

/**
 * 多尺度检测：图像金字塔（每次缩小 1/scaleFactor），各尺度滑窗检测，
 * 框映射回原图坐标后 NMS 合并
 */
export async function detectFacesMultiScale(
  gray: Uint8ClampedArray,
  w: number,
  h: number,
  stumps: Stump[],
  win = 24,
  opts: MultiScaleOptions = {},
): Promise<{ boxes: DetBox[]; stats: ScaleStat[] }> {
  const scaleFactor = opts.scaleFactor ?? 1.25
  const minScale = opts.minScale ?? 0.12
  const step = opts.step ?? 2
  const totalAlpha = stumps.reduce((a, s) => a + s.alpha, 0)
  const thr = (opts.thrRatio ?? 0.3) * totalAlpha
  const boxes: DetBox[] = []
  const stats: ScaleStat[] = []
  for (let scale = Math.min(1, opts.maxScale ?? 1); scale >= minScale; scale /= scaleFactor) {
    const nw = Math.round(w * scale)
    const nh = Math.round(h * scale)
    if (nw < win || nh < win) break
    const small = nw === w && nh === h ? gray : resizeGrayNearest(gray, w, h, nw, nh)
    const int = integralImage(small, nw, nh)
    // 平方积分图：用于逐窗口 z-score 归一化的 σ 计算（O(1) 查表）
    const sq = new Float64Array(small.length)
    for (let i = 0; i < small.length; i++) sq[i] = small[i] * small[i]
    const intSq = integralImage(sq, nw, nh)
    const scan = detectWindows(int, intSq, nw + 1, nw, nh, stumps, win, step, thr)
    for (const d of scan.wins) {
      boxes.push({ x: d.x / scale, y: d.y / scale, w: win / scale, h: win / scale, score: d.score })
    }
    stats.push({ scale, found: scan.wins.length, total: scan.total, rejected: scan.rejected })
    if (opts.onScale) await opts.onScale(scale, scan.wins)
    await new Promise((r) => setTimeout(r, 0))
  }
  // 重叠框聚类（嵌套剔除 + IoU 聚类留最高分）→ NMS 兜底 → 最小尺寸过滤
  const merged = clusterBoxes(boxes, 0.3)
  const keep = nmsBoxes(merged, 0.3)
  const minBox = opts.minBoxPx ?? 0
  const out = keep.map((i) => merged[i]).filter((b) => b.w >= minBox && b.h >= minBox)
  return { boxes: out, stats }
}
