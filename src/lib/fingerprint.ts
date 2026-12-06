/**
 * 指纹识别全管线（浏览器实现，纯数组 API，可在 Node 环境测试）
 * 流程与课件 ch6.3 对应：
 *  1. 合成指纹生成：脊线相位模型（环型纹路 + 平滑噪声 + 断纹 + 传感器噪声）
 *  2. 方向场估计：Sobel 梯度 + 结构张量，逐块求脊线方向
 *  3. Gabor 增强：8 方向 Gabor 带通核沿脊线方向卷积
 *  4. 自适应二值化：积分图求块均值阈值
 *  5. Zhang-Suen 细化：迭代删除边界像素得到单像素骨架
 *  6. 细节点提取：crossing number（CN=1 端点 / CN=3 分叉点）
 *  7. 细节点匹配：参考点对估计旋转平移，一致细节点计数评分
 */

// ==================== 可复现随机数 ====================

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

/** 平滑值噪声场：格点随机值 + smootherstep 双线性插值，取值 [-1,1]（模型空间采样，随图案旋转） */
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

// ==================== 1. 合成指纹生成 ====================

export interface FingerprintParams {
  w: number
  h: number
  /** 纹型种子：决定核心位置与全部随机分量 */
  seed: number
  /** 核心点位置（默认在图中部随机） */
  cx?: number
  cy?: number
  /** 脊线周期（像素），默认 11 */
  lambda?: number
  /** 环路弯曲强度（占 lambda 的比例），默认 0.8（形成箕型纹路的环状核心） */
  bend?: number
  /** 二阶谐波弯曲（px）：脊线流场的高次分量，使部分脊线自然合并/分叉，默认 2.4 */
  quadPx?: number
  /** 整体旋转（弧度），用于生成"同一枚指纹的旋转版本" */
  rotation?: number
  /** 加性噪声种子 */
  noiseSeed?: number
  /** 加性噪声强度 0..0.5，默认 0.025 */
  noiseLevel?: number
  /** 断纹噪声种子（模型空间，随图案一起旋转） */
  breakSeed?: number
  /** 断纹强度 0..1，默认 0.32 */
  breakLevel?: number
  /** 采集窗口暗边宽度（px）：默认 0（不启用；暗边端点不随旋转一致，仅作展示选项） */
  margin?: number
  /** 脊线对比度 0..1，默认 0.85 */
  contrast?: number
}

/**
 * 合成指纹：脊线 = 相位模型 cos(k·(r + bend·cosα)) 的等值线（环型/箕型纹路），
 * 叠加平滑相位扰动、随机断纹与传感器噪声。输出灰度 0..255（脊线亮、谷线暗）。
 */
export function syntheticFingerprint(p: FingerprintParams): Uint8ClampedArray {
  const { w, h } = p
  const seed = p.seed >>> 0
  const rnd = seededRandom(seed)
  const cx = p.cx ?? Math.round(w * (0.38 + rnd() * 0.24))
  const cy = p.cy ?? Math.round(h * (0.38 + rnd() * 0.24))
  const lambda = p.lambda ?? 11
  const bendPx = (p.bend ?? 0.8) * lambda
  const quadPx = p.quadPx ?? 2.4
  const quadPhase = rnd() * Math.PI * 2
  const rot = p.rotation ?? 0
  const noiseLevel = p.noiseLevel ?? 0.025
  const breakLevel = p.breakLevel ?? 0.32
  const margin = p.margin ?? 0
  const contrast = p.contrast ?? 0.85
  const cosR = Math.cos(rot)
  const sinR = Math.sin(rot)
  const phaseNoise = makeValueNoise(seed ^ 0x9e3779b9, w, h, 14)
  const breakField = makeValueNoise(p.breakSeed ?? seed ^ 0x85ebca6b, w, h, 18)
  const nRnd = seededRandom(p.noiseSeed ?? seed ^ 0xc2b2ae35)
  const out = new Uint8ClampedArray(w * h)
  const hw = w / 2
  const hh = h / 2
  const breakThr = 1 - breakLevel * 1.6
  const k = (2 * Math.PI) / lambda
  // 脊线桥接点（模型空间，随图案旋转）：把相邻两条脊线连起来 → 骨架中形成分叉点
  const bridges: { bx: number; by: number; br: number; ba: number }[] = []
  for (let i = 0; i < 4; i++) {
    const bang = rnd() * Math.PI * 2
    const brad = (0.35 + rnd() * 0.4) * w // 桥的位置半径
    bridges.push({ bx: cx + Math.cos(bang) * brad, by: cy + Math.sin(bang) * brad, br: 5 + rnd() * 2, ba: 0.3 + rnd() * 0.12 })
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // 图像坐标 → 模型坐标（绕图像中心反向旋转，保证旋转版本与原图同纹型）
      const rx = x - hw
      const ry = y - hh
      const mx = hw + cosR * rx + sinR * ry
      const my = hh - sinR * rx + cosR * ry
      const dx = mx - cx
      const dy = my - cy
      const r = Math.hypot(dx, dy)
      const alpha = Math.atan2(dy, dx)
      let phase = k * (r + bendPx * Math.cos(alpha) + quadPx * Math.cos(2 * alpha + quadPhase))
      phase += phaseNoise(mx, my) * 0.8
      let v = 0.5 + 0.5 * Math.cos(phase) // 1=脊线 0=谷线
      if (breakField(mx, my) > breakThr && v > 0.5) v = 0.18 // 断纹：把脊线局部压回谷线
      // 脊线桥接：桥位附近把谷线填成脊线 → 相邻脊线合并，形成分叉点
      for (const b of bridges) {
        const dxb = mx - b.bx
        const dyb = my - b.by
        const rb = Math.hypot(dxb, dyb)
        if (rb < b.br) {
          let da = Math.abs(Math.atan2(dyb, dxb) - b.ba)
          if (da > Math.PI) da = Math.PI * 2 - da
          if (da < 0.3) v = 1
        }
      }
      // 采集窗口暗边：边缘的脊线终止于窗口内 → 形成边缘端点（随图案旋转保持一致）
      if (x < margin || y < margin || x >= w - margin || y >= h - margin) v = 0.15
      let g = 128 + (v - 0.5) * 2 * 255 * contrast
      g += (nRnd() * 2 - 1) * noiseLevel * 255
      out[y * w + x] = Math.max(0, Math.min(255, g))
    }
  }
  return out
}

// ==================== 2. 方向场估计 ====================

export interface OrientationField {
  /** 块大小（像素） */
  block: number
  /** 块网格宽高 */
  bw: number
  bh: number
  /** 每块脊线方向（弧度 [0,π)），长度 bw*bh */
  angles: Float32Array
}

/**
 * 方向场估计：逐像素 Sobel 梯度 → 块内结构张量
 * [ΣGx²  ΣGxGy] 的主方向即梯度方向，脊线方向与其垂直：
 * [ΣGxGy ΣGy² ]
 * θ = 0.5·atan2(2ΣGxGy, ΣGx²−ΣGy²) + π/2，再对 cos2θ/sin2θ 做 3×3 平滑
 */
export function estimateOrientation(gray: Uint8ClampedArray, w: number, h: number, block = 8): OrientationField {
  const bw = Math.ceil(w / block)
  const bh = Math.ceil(h / block)
  const gxx = new Float64Array(bw * bh)
  const gyy = new Float64Array(bw * bh)
  const gxy = new Float64Array(bw * bh)
  for (let y = 1; y < h - 1; y++) {
    const row = y * w
    for (let x = 1; x < w - 1; x++) {
      const gx = (gray[row + x + 1] - gray[row + x - 1]) * 0.5
      const gy = (gray[row + w + x] - gray[row - w + x]) * 0.5
      const bi = (y / block) | 0
      const bj = (x / block) | 0
      const idx = bi * bw + bj
      gxx[idx] += gx * gx
      gyy[idx] += gy * gy
      gxy[idx] += gx * gy
    }
  }
  const raw = new Float32Array(bw * bh)
  for (let i = 0; i < bw * bh; i++) {
    let a = 0.5 * Math.atan2(2 * gxy[i], gxx[i] - gyy[i]) + Math.PI / 2
    if (a < 0) a += Math.PI
    if (a >= Math.PI) a -= Math.PI
    raw[i] = a
  }
  // 角度平滑：对 cos2θ / sin2θ 做 3×3 均值，避免 π/0 跳变
  const smooth = new Float32Array(bw * bh)
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      let sc = 0
      let ss = 0
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const yy = by + dy
          const xx = bx + dx
          if (yy < 0 || yy >= bh || xx < 0 || xx >= bw) continue
          const a = raw[yy * bw + xx]
          sc += Math.cos(2 * a)
          ss += Math.sin(2 * a)
        }
      }
      let a2 = 0.5 * Math.atan2(ss, sc)
      if (a2 < 0) a2 += Math.PI
      smooth[by * bw + bx] = a2
    }
  }
  return { block, bw, bh, angles: smooth }
}

// ==================== 3. Gabor 增强 ====================

/**
 * Gabor 增强：预计算 16 个离散方向的偶对称 Gabor 带通核（去直流），
 * 核沿"梯度方向"（垂直脊线）振荡，才能对脊线频率做带通放大 —— 增强脊线对比度；
 * 每块按其方向取相邻两个核线性插值后卷积，插值避免方向量化造成的块状伪影。
 */
export function enhanceGabor(
  gray: Uint8ClampedArray,
  w: number,
  h: number,
  field: OrientationField,
  lambda = 9,
  kSize = 15,
): Uint8ClampedArray {
  const sig = kSize / 3.5
  const sig2 = 2 * sig * sig
  const half = (kSize - 1) / 2
  const dirs = 16
  const kernels: Float32Array[] = []
  for (let k = 0; k < dirs; k++) {
    const theta = (k * Math.PI) / dirs
    const cosT = Math.cos(theta)
    const sinT = Math.sin(theta)
    const kern = new Float32Array(kSize * kSize)
    let sum = 0
    for (let ky = 0; ky < kSize; ky++) {
      for (let kx = 0; kx < kSize; kx++) {
        const xx = kx - half
        const yy = ky - half
        const xr = xx * cosT + yy * sinT
        const yr = -xx * sinT + yy * cosT
        const g = Math.exp(-(xr * xr + yr * yr) / sig2) * Math.cos((2 * Math.PI * xr) / lambda)
        kern[ky * kSize + kx] = g
        sum += g
      }
    }
    const mean = sum / (kSize * kSize)
    for (let i = 0; i < kern.length; i++) kern[i] -= mean // 去直流分量 → 带通
    kernels.push(kern)
  }
  // 每块预计算插值核（块内方向一致）
  const blockKernels: Float32Array[] = new Array(field.bw * field.bh)
  for (let bi = 0; bi < field.bh; bi++) {
    for (let bj = 0; bj < field.bw; bj++) {
      const ang = field.angles[bi * field.bw + bj]
      // 核振荡方向 = 梯度方向（脊线方向 + π/2）
      const t = ((ang + Math.PI / 2) / Math.PI) * dirs
      const k0 = Math.floor(t) % dirs
      const k1 = (k0 + 1) % dirs
      const frac = t - Math.floor(t)
      const a = kernels[k0]
      const b = kernels[k1]
      const blend = new Float32Array(kSize * kSize)
      for (let i = 0; i < blend.length; i++) blend[i] = a[i] * (1 - frac) + b[i] * frac
      blockKernels[bi * field.bw + bj] = blend
    }
  }
  const out = new Uint8ClampedArray(w * h)
  for (let y = 0; y < h; y++) {
    const row = y * w
    const bi = Math.min(field.bh - 1, (y / field.block) | 0)
    for (let x = 0; x < w; x++) {
      const bj = Math.min(field.bw - 1, (x / field.block) | 0)
      const kern = blockKernels[bi * field.bw + bj]
      let acc = 0
      for (let ky = 0; ky < kSize; ky++) {
        const sy = y + ky - half
        if (sy < 0 || sy >= h) continue
        const sRow = sy * w
        const kRow = ky * kSize
        for (let kx = 0; kx < kSize; kx++) {
          const sx = x + kx - half
          if (sx < 0 || sx >= w) continue
          acc += (gray[sRow + sx] - 128) * kern[kRow + kx]
        }
      }
      out[row + x] = Math.max(0, Math.min(255, 128 + acc * 1.8))
    }
  }
  return out
}

// ==================== 4. 二值化 ====================

/**
 * 全局阈值二值化：Gabor 增强输出是零均值带通结果（对比度已归一化），
 * 直接以阈值 t 分离脊线(1)/谷线(0)。
 */
export function thresholdGlobal(gray: Uint8ClampedArray, w: number, h: number, t = 128): Uint8Array {
  const out = new Uint8Array(w * h)
  for (let i = 0; i < w * h; i++) out[i] = gray[i] > t ? 1 : 0
  return out
}

/**
 * 自适应二值化：积分图 O(1) 求局部块均值，像素高于块均值 + 偏移判为脊线(1)。
 * 适合对比度在图像内缓慢变化的真实指纹扫描图（本演示用全局阈值，此函数保留作对比）。
 */
export function adaptiveThreshold(gray: Uint8ClampedArray, w: number, h: number, block = 16, offset = 8): Uint8Array {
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
  const half = block >> 1
  const out = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - half)
      const y0 = Math.max(0, y - half)
      const x1 = Math.min(w, x + half)
      const y1 = Math.min(h, y + half)
      const area = (x1 - x0) * (y1 - y0)
      const sum = int[y1 * iw + x1] - int[y0 * iw + x1] - int[y1 * iw + x0] + int[y0 * iw + x0]
      out[y * w + x] = gray[y * w + x] > sum / area + offset ? 1 : 0
    }
  }
  return out
}

// ==================== 5. Zhang-Suen 细化 ====================

/**
 * Zhang-Suen 细化：反复删除满足条件的边界像素（两个子迭代交替），
 * 直到骨架收敛为单像素宽的脊线。只处理内部像素（1 ≤ x < w−1）。
 */
export function thinZhangSuen(bin: Uint8Array, w: number, h: number): Uint8Array {
  const img = Uint8Array.from(bin)
  const del = new Uint8Array(w * h)
  let changed = true
  let guard = 0
  while (changed && guard++ < 100) {
    changed = false
    del.fill(0)
    // 子迭代一
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        if (zhangDelete(img, w, x, y, 1)) del[y * w + x] = 1
      }
    }
    changed = applyDeletes(img, del, w, h) || changed
    // 子迭代二
    del.fill(0)
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        if (zhangDelete(img, w, x, y, 2)) del[y * w + x] = 1
      }
    }
    changed = applyDeletes(img, del, w, h) || changed
  }
  return img
}

/** 判断像素是否满足 Zhang-Suen 删除条件（step: 1 或 2） */
function zhangDelete(img: Uint8Array, w: number, x: number, y: number, step: number): boolean {
  const p = y * w + x
  if (!img[p]) return false
  const n = [
    img[p - w], // P2 上
    img[p - w + 1], // P3 右上
    img[p + 1], // P4 右
    img[p + w + 1], // P5 右下
    img[p + w], // P6 下
    img[p + w - 1], // P7 左下
    img[p - 1], // P8 左
    img[p - w - 1], // P9 左上
  ]
  let b = 0
  for (let i = 0; i < 8; i++) b += n[i]
  if (b < 2 || b > 6) return false
  let a = 0
  for (let i = 0; i < 8; i++) {
    if (n[i] === 0 && n[(i + 1) % 8] === 1) a++
  }
  if (a !== 1) return false
  if (step === 1) {
    if (n[0] * n[2] * n[4] !== 0) return false // P2·P4·P6
    if (n[2] * n[4] * n[6] !== 0) return false // P4·P6·P8
  } else {
    if (n[0] * n[2] * n[6] !== 0) return false // P2·P4·P8
    if (n[0] * n[4] * n[6] !== 0) return false // P2·P6·P8
  }
  return true
}

/** 应用删除标记，返回是否有像素被删 */
function applyDeletes(img: Uint8Array, del: Uint8Array, w: number, h: number): boolean {
  let changed = false
  for (let i = 0; i < w * h; i++) {
    if (del[i]) {
      img[i] = 0
      changed = true
    }
  }
  return changed
}

/**
 * 毛刺剔除（伪细节点消除）：沿端点出发沿骨架行进，若在 maxLen 步内遇到分叉点，
 * 说明这是一条噪声毛刺，整段删除（分叉点恢复为普通脊线点）。迭代多次直到稳定。
 */
export function removeSpurs(skel: Uint8Array, w: number, h: number, maxLen = 6, rounds = 4): Uint8Array {
  const img = Uint8Array.from(skel)
  for (let round = 0; round < rounds; round++) {
    // 找当前所有端点
    const endpoints: number[] = []
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const p = y * w + x
        if (!img[p]) continue
        let cnt = 0
        for (const o of [-w - 1, -w, -w + 1, -1, 1, w - 1, w, w + 1]) {
          if (img[p + o]) cnt++
        }
        if (cnt === 1) endpoints.push(p)
      }
    }
    // 从每个端点沿脊线行走，若短距离内到达分叉点则删除整条毛刺
    for (const start of endpoints) {
      const path: number[] = [start]
      let cur = start
      let prev = -1
      let hitBranch = false
      while (path.length <= maxLen) {
        const neigh: number[] = []
        for (const o of [-w - 1, -w, -w + 1, -1, 1, w - 1, w, w + 1]) {
          const q = cur + o
          if (q !== prev && img[q]) neigh.push(q)
        }
        if (neigh.length === 0) break // 孤立点
        if (neigh.length > 1) {
          hitBranch = true
          break // 到达分叉点
        }
        prev = cur
        cur = neigh[0]
        path.push(cur)
      }
      if (hitBranch) {
        for (const p of path) img[p] = 0
      }
    }
  }
  return img
}

// ==================== 6. 细节点提取 ====================

export interface Minutia {
  x: number
  y: number
  /** 0=端点（CN=1） 1=分叉点（CN=3） */
  type: 0 | 1
  /** 脊线方向（弧度 [0,π)） */
  angle: number
}

/**
 * 细节点提取：对骨架前景像素计算 crossing number
 * CN = 0.5·Σ|P_{i+1} − P_i|：CN=1 端点、CN=2 脊线内部点、CN=3 分叉点。
 * 方向：沿骨架行走 8 步取方向（端点=唯一路径方向；分叉=夹角最小的两支臂平均），
 * 连续值且旋转一致；路径过短时回退到方向场双线性采样。
 */
export function extractMinutiae(skel: Uint8Array, w: number, h: number, field?: OrientationField): Minutia[] {
  const res: Minutia[] = []
  for (let y = 1; y < h - 1; y++) {
    const row = y * w
    for (let x = 1; x < w - 1; x++) {
      const p = row + x
      if (!skel[p]) continue
      const n = [
        skel[p - w], // 上
        skel[p - w + 1], // 右上
        skel[p + 1], // 右
        skel[p + w + 1], // 右下
        skel[p + w], // 下
        skel[p + w - 1], // 左下
        skel[p - 1], // 左
        skel[p - w - 1], // 左上
      ]
      let cn = 0
      for (let i = 0; i < 8; i++) cn += Math.abs(n[(i + 1) % 8] - n[i])
      cn >>= 1
      if (cn !== 1 && cn !== 3) continue
      const angle = minutiaAngle(skel, w, h, x, y, cn, field)
      res.push({ x, y, type: cn === 1 ? 0 : 1, angle })
    }
  }
  return res
}

/** 沿骨架行走估计细节点方向（弧度 [0,π)） */
function minutiaAngle(
  skel: Uint8Array,
  w: number,
  h: number,
  x: number,
  y: number,
  cn: number,
  field?: OrientationField,
): number {
  const walk = (sx: number, sy: number, px: number, py: number, steps: number): [number, number] => {
    let cx = sx
    let cy = sy
    let lx = px
    let ly = py
    for (let i = 0; i < steps; i++) {
      let nx = -1
      let ny = -1
      for (const [ox, oy] of [
        [0, -1],
        [1, -1],
        [1, 0],
        [1, 1],
        [0, 1],
        [-1, 1],
        [-1, 0],
        [-1, -1],
      ]) {
        const qx = cx + ox
        const qy = cy + oy
        if (qx === lx && qy === ly) continue
        if (qx < 0 || qy < 0 || qx >= w || qy >= h) continue
        if (skel[qy * w + qx]) {
          nx = qx
          ny = qy
          break
        }
      }
      if (nx < 0) break
      lx = cx
      ly = cy
      cx = nx
      cy = ny
    }
    return [cx - sx, cy - sy]
  }
  if (cn === 1) {
    const [dx, dy] = walk(x, y, -9, -9, 8)
    if (Math.abs(dx) + Math.abs(dy) >= 3) {
      let a = Math.atan2(dy, dx)
      if (a < 0) a += Math.PI
      return a
    }
  } else {
    // 分叉点：三支臂各走 4 步，取夹角最小的两支平均（Y 型分叉的"前向"方向）
    const dirs: [number, number][] = []
    for (const [ox, oy] of [
      [0, -1],
      [1, -1],
      [1, 0],
      [1, 1],
      [0, 1],
      [-1, 1],
      [-1, 0],
      [-1, -1],
    ]) {
      const qx = x + ox
      const qy = y + oy
      if (qx < 0 || qy < 0 || qx >= w || qy >= h) continue
      if (skel[qy * w + qx]) {
        const [dx, dy] = walk(qx, qy, x, y, 4)
        if (Math.abs(dx) + Math.abs(dy) >= 2) dirs.push([dx, dy])
      }
    }
    if (dirs.length >= 2) {
      let bestPair: [number, number] | null = null
      let bestAng = Math.PI
      for (let i = 0; i < dirs.length; i++) {
        for (let j = i + 1; j < dirs.length; j++) {
          const a1 = Math.atan2(dirs[i][1], dirs[i][0])
          const a2 = Math.atan2(dirs[j][1], dirs[j][0])
          let d = Math.abs(a1 - a2)
          if (d > Math.PI) d = Math.PI * 2 - d
          if (d < bestAng) {
            bestAng = d
            bestPair = [dirs[i][0] + dirs[j][0], dirs[i][1] + dirs[j][1]]
          }
        }
      }
      if (bestPair) {
        let a = Math.atan2(bestPair[1], bestPair[0])
        if (a < 0) a += Math.PI
        return a
      }
    }
  }
  return field ? sampleFieldAngle(field, x, y) : 0
}

/** 方向场双线性采样（弧度 [0,π)），按 cos2θ/sin2θ 分量插值避免 π/0 跳变 */
function sampleFieldAngle(field: OrientationField, x: number, y: number): number {
  const fx = x / field.block - 0.5
  const fy = y / field.block - 0.5
  const x0 = Math.max(0, Math.min(field.bw - 2, Math.floor(fx)))
  const y0 = Math.max(0, Math.min(field.bh - 2, Math.floor(fy)))
  const tx = Math.max(0, Math.min(1, fx - x0))
  const ty = Math.max(0, Math.min(1, fy - y0))
  const a00 = field.angles[y0 * field.bw + x0]
  const a10 = field.angles[y0 * field.bw + x0 + 1]
  const a01 = field.angles[(y0 + 1) * field.bw + x0]
  const a11 = field.angles[(y0 + 1) * field.bw + x0 + 1]
  let sc = 0
  let ss = 0
  const w00 = (1 - tx) * (1 - ty)
  const w10 = tx * (1 - ty)
  const w01 = (1 - tx) * ty
  const w11 = tx * ty
  sc = Math.cos(2 * a00) * w00 + Math.cos(2 * a10) * w10 + Math.cos(2 * a01) * w01 + Math.cos(2 * a11) * w11
  ss = Math.sin(2 * a00) * w00 + Math.sin(2 * a10) * w10 + Math.sin(2 * a01) * w01 + Math.sin(2 * a11) * w11
  let res = 0.5 * Math.atan2(ss, sc)
  if (res < 0) res += Math.PI
  return res
}

// ==================== 7. 细节点匹配 ====================

export interface MinutiaeMatch {
  /** 匹配分数 = 一致细节点对数 / min(n1, n2) */
  score: number
  /** 一致匹配的细节点下标对（m1 下标, m2 下标） */
  pairs: [number, number][]
  /** 估计旋转角（弧度） */
  rotation: number
  /** 估计平移量 */
  tx: number
  ty: number
}

/**
 * 细节点匹配：枚举"参考点对"（同类型）估计刚体变换（旋转 + 平移），
 * 变换 m1 后贪心搜索 m2 中距离 ≤ radius 且方向差 ≤ angleTol 的一致点，
 * 取分数最高的对齐方案，最后在最优解附近做局部精化（微调旋转与平移）。
 * 角度按模 π 比较（脊线方向无正反）。
 */
export function matchMinutiae(
  m1: Minutia[],
  m2: Minutia[],
  opts: { radius?: number; angleTol?: number; maxRef?: number } = {},
): MinutiaeMatch {
  const radius = opts.radius ?? 6
  const angleTol = opts.angleTol ?? Math.PI / 6
  const maxRef = opts.maxRef ?? 20
  const n1 = m1.length
  const n2 = m2.length
  const empty: MinutiaeMatch = { score: 0, pairs: [], rotation: 0, tx: 0, ty: 0 }
  if (n1 === 0 || n2 === 0) return empty
  const countMatches = (d: number, tx: number, ty: number): [number, number][] => {
    const cosR = Math.cos(d)
    const sinR = Math.sin(d)
    const used = new Uint8Array(n2)
    const pairs: [number, number][] = []
    for (let a = 0; a < n1; a++) {
      const qx = cosR * m1[a].x - sinR * m1[a].y + tx
      const qy = sinR * m1[a].x + cosR * m1[a].y + ty
      let qa = m1[a].angle + d
      if (qa >= Math.PI) qa -= Math.PI
      let bestB = -1
      let bestDist = radius
      for (let b = 0; b < n2; b++) {
        if (used[b] || m2[b].type !== m1[a].type) continue
        const ddx = qx - m2[b].x
        const ddy = qy - m2[b].y
        const dist = Math.sqrt(ddx * ddx + ddy * ddy)
        if (dist > bestDist) continue
        let ad = Math.abs(qa - m2[b].angle)
        if (ad > Math.PI / 2) ad = Math.PI - ad
        if (ad > angleTol) continue
        bestB = b
        bestDist = dist
      }
      if (bestB >= 0) {
        used[bestB] = 1
        pairs.push([a, bestB])
      }
    }
    return pairs
  }
  let best = empty
  const ref1 = Math.min(maxRef, n1)
  const ref2 = Math.min(maxRef, n2)
  for (let i = 0; i < ref1; i++) {
    for (let j = 0; j < ref2; j++) {
      if (m1[i].type !== m2[j].type) continue
      // 参考点对 (i,j) 估计旋转与平移
      let d = m2[j].angle - m1[i].angle
      d = ((d % Math.PI) + Math.PI) % Math.PI
      const cosR = Math.cos(d)
      const sinR = Math.sin(d)
      const tx = m2[j].x - (cosR * m1[i].x - sinR * m1[i].y)
      const ty = m2[j].y - (sinR * m1[i].x + cosR * m1[i].y)
      const pairs = countMatches(d, tx, ty)
      const score = pairs.length / Math.min(n1, n2)
      if (score > best.score) {
        best = { score, pairs, rotation: d, tx, ty }
      }
    }
  }
  // 局部精化：最优解附近微调旋转（±10°，2° 步长）与平移（±4px，2px 步长）
  const d0 = best.rotation
  const tx0 = best.tx
  const ty0 = best.ty
  for (let di = -5; di <= 5; di++) {
    const d = d0 + (di * Math.PI) / 90
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const pairs = countMatches(d, tx0 + dx * 2, ty0 + dy * 2)
        const score = pairs.length / Math.min(n1, n2)
        if (score > best.score) {
          best = { score, pairs, rotation: d, tx: tx0 + dx * 2, ty: ty0 + dy * 2 }
        }
      }
    }
  }
  return best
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

/** 0/1 二值图 → RGBA ImageData（1=黑脊线显示，白底） */
export function binToImageData(bin: Uint8Array, w: number, h: number): ImageData {
  const id = new ImageData(w, h)
  const d = id.data
  for (let i = 0; i < bin.length; i++) {
    const v = bin[i] ? 0 : 255
    d[i * 4] = v
    d[i * 4 + 1] = v
    d[i * 4 + 2] = v
    d[i * 4 + 3] = 255
  }
  return id
}
