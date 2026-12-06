/**
 * 图像分类 · 传统路线工具库（纯 TypeScript，浏览器内运行）
 * 管线：denseSIFT 描述子 → K-Means 视觉词典 → 词袋直方图 → 线性 SVM 分类
 * 全部算法确定性实现（可指定随机种子），便于教学演示与本地验证
 */
import { toGrayscale, gradientSobel } from './image'

// ==================== 确定性随机数 ====================

/** mulberry32 伪随机数发生器：给定种子返回 [0,1) 均匀随机函数（结果可复现） */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// ==================== denseSIFT 特征提取 ====================

/** denseSIFT 提取结果 */
export interface DenseSiftResult {
  /** 每个网格点的 128 维描述子（4×4 空间格 × 8 方向） */
  descriptors: Float32Array[]
  /** 描述子对应的网格点位置（像素坐标，patch 左上角） */
  positions: { x: number; y: number }[]
}

/**
 * denseSIFT 描述子：在图像上按固定步长铺设网格点，每个点处统计
 * patch 内 4×4 空间格的 8 方向梯度直方图（每格 4×4 像素，patch=16）
 * 描述子做 L2 归一化 + 0.2 截断 + 再归一化（标准 SIFT 后处理，抗光照变化）
 */
export function denseSiftDescriptors(
  src: ImageData,
  patch = 16,
  step = 8,
  bins = 8
): DenseSiftResult {
  const gray = toGrayscale(src)
  const w = gray.width
  const h = gray.height
  const grad = gradientSobel(gray)
  const gx = grad.gx
  const gy = grad.gy
  const cell = patch / 4 // 每格边长（patch=16 时为 4）
  const descriptors: Float32Array[] = []
  const positions: { x: number; y: number }[] = []
  for (let y0 = 0; y0 + patch <= h; y0 += step) {
    for (let x0 = 0; x0 + patch <= w; x0 += step) {
      const desc = new Float32Array(16 * bins)
      for (let py = 0; py < patch; py++) {
        for (let px = 0; px < patch; px++) {
          const p = (y0 + py) * w + (x0 + px)
          const m = Math.hypot(gx[p], gy[p])
          if (m < 1e-6) continue
          let theta = Math.atan2(gy[p], gx[p])
          if (theta < 0) theta += Math.PI * 2 // 映射到 [0, 2π)
          const b = Math.min(bins - 1, Math.floor(theta / ((Math.PI * 2) / bins)))
          const cx = Math.min(3, Math.floor(px / cell))
          const cy = Math.min(3, Math.floor(py / cell))
          desc[(cy * 4 + cx) * bins + b] += m
        }
      }
      // L2 归一化 → 0.2 截断 → 再归一化
      let norm = 0
      for (let i = 0; i < desc.length; i++) norm += desc[i] * desc[i]
      norm = Math.sqrt(norm)
      if (norm > 1e-8) {
        for (let i = 0; i < desc.length; i++) {
          desc[i] = Math.min(desc[i] / norm, 0.2)
        }
        norm = 0
        for (let i = 0; i < desc.length; i++) norm += desc[i] * desc[i]
        norm = Math.sqrt(norm)
        for (let i = 0; i < desc.length; i++) desc[i] /= norm
      }
      descriptors.push(desc)
      positions.push({ x: x0, y: y0 })
    }
  }
  return { descriptors, positions }
}

// ==================== K-Means 聚类 ====================

/** K-Means 聚类结果 */
export interface KMeansResult {
  /** 最终簇中心 */
  centers: Float32Array[]
  /** 每个样本的簇标签 */
  labels: Int32Array
  /** 实际迭代轮数 */
  iterations: number
  /** 每轮迭代后的 SSE（平方误差和，用于肘部法则） */
  sse: number[]
}

function squaredL2(a: Float32Array, b: Float32Array): number {
  let s = 0
  for (let i = 0; i < a.length; i++) {
    const d = a[i] - b[i]
    s += d * d
  }
  return s
}

/**
 * K-Means 聚类：kmeans++ 初始化（种子可复现）→ 迭代分配/更新中心直到收敛
 * @param points 样本集合（维度一致）
 * @param k 簇数
 * @param maxIter 最大迭代轮数
 * @param seed 随机种子（初始化可复现）
 */
export function kmeansCluster(
  points: Float32Array[],
  k: number,
  maxIter = 30,
  seed = 1
): KMeansResult {
  const n = points.length
  const dim = points[0].length
  const rng = mulberry32(seed)
  const centers: Float32Array[] = []
  // kmeans++ 初始化：首个中心随机，后续按距离平方加权采样
  centers.push(points[Math.floor(rng() * n)].slice())
  const d2 = new Float32Array(n)
  while (centers.length < k) {
    let sum = 0
    for (let i = 0; i < n; i++) {
      let best = Infinity
      for (const c of centers) {
        const d = squaredL2(points[i], c)
        if (d < best) best = d
      }
      d2[i] = best
      sum += best
    }
    if (sum < 1e-12) {
      // 全部重合（退化）：随机挑一个样本
      centers.push(points[Math.floor(rng() * n)].slice())
      continue
    }
    let r = rng() * sum
    let idx = n - 1
    for (let i = 0; i < n; i++) {
      r -= d2[i]
      if (r <= 0) {
        idx = i
        break
      }
    }
    centers.push(points[idx].slice())
  }
  const labels = new Int32Array(n)
  const sse: number[] = []
  let iterations = 0
  for (let iter = 0; iter < maxIter; iter++) {
    iterations++
    // 分配
    let total = 0
    for (let i = 0; i < n; i++) {
      let best = 0
      let bestD = Infinity
      for (let c = 0; c < k; c++) {
        const d = squaredL2(points[i], centers[c])
        if (d < bestD) {
          bestD = d
          best = c
        }
      }
      labels[i] = best
      total += bestD
    }
    sse.push(total)
    // 更新中心
    const sums: Float32Array[] = []
    const counts = new Int32Array(k)
    for (let c = 0; c < k; c++) sums.push(new Float32Array(dim))
    for (let i = 0; i < n; i++) {
      const c = labels[i]
      const s = sums[c]
      const p = points[i]
      for (let d = 0; d < dim; d++) s[d] += p[d]
      counts[c]++
    }
    let changed = false
    for (let c = 0; c < k; c++) {
      if (counts[c] === 0) {
        // 空簇：重置为离中心最远的样本，避免退化
        let far = 0
        let farD = -1
        for (let i = 0; i < n; i++) {
          const d = squaredL2(points[i], centers[c])
          if (d > farD) {
            farD = d
            far = i
          }
        }
        centers[c] = points[far].slice()
        changed = true
        continue
      }
      for (let d = 0; d < dim; d++) {
        const v = sums[c][d] / counts[c]
        if (Math.abs(v - centers[c][d]) > 1e-9) changed = true
        centers[c][d] = v
      }
    }
    if (!changed) break
  }
  return { centers, labels, iterations, sse }
}

// ==================== 词袋模型 ====================

/**
 * 词袋直方图：把每张图像的描述子量化到最近的视觉单词，统计直方图并做 L1 归一化
 * （直方图长度 = 词典大小 k，可视为该图像的"单词频率"特征向量）
 */
export function bowHistogram(descriptors: Float32Array[], centers: Float32Array[]): Float32Array {
  const k = centers.length
  const hist = new Float32Array(k)
  if (descriptors.length === 0) return hist
  for (const d of descriptors) {
    let best = 0
    let bestD = Infinity
    for (let c = 0; c < k; c++) {
      const dist = squaredL2(d, centers[c])
      if (dist < bestD) {
        bestD = dist
        best = c
      }
    }
    hist[best]++
  }
  const inv = 1 / descriptors.length
  for (let c = 0; c < k; c++) hist[c] *= inv
  return hist
}

// ==================== 线性 SVM（一对一多分类） ====================

/** 线性 SVM 模型：one-vs-rest，每类一个权重向量 */
export interface SvmModel {
  /** 权重矩阵 numClasses × dim（行优先） */
  w: Float32Array
  /** 偏置 numClasses */
  b: Float32Array
  numClasses: number
  dim: number
}

/** 确定性 Fisher-Yates 洗牌（返回索引排列） */
function seededShuffle(n: number, rng: () => number): Int32Array {
  const arr = new Int32Array(n)
  for (let i = 0; i < n; i++) arr[i] = i
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    const t = arr[i]
    arr[i] = arr[j]
    arr[j] = t
  }
  return arr
}

/**
 * 线性 SVM 训练：hinge 损失 + 随机梯度下降（one-vs-rest 多分类）
 * 正样本目标 +1，其余类别目标 -1，间隔不足 1 时沿次梯度更新
 * @param features 样本特征（维度一致）
 * @param labels 类别标签（0 ~ numClasses-1）
 * @param numClasses 类别数
 * @param epochs 数据遍历轮数
 * @param lr 初始学习率（每轮按 1/(1+0.3t) 衰减）
 * @param seed 洗牌种子（训练过程可复现）
 */
export function trainLinearSvm(
  features: Float32Array[],
  labels: number[],
  numClasses: number,
  epochs = 60,
  lr = 0.4,
  seed = 1,
  onEpoch?: (epoch: number, model: SvmModel) => void
): SvmModel {
  const dim = features[0].length
  const w = new Float32Array(numClasses * dim)
  const b = new Float32Array(numClasses)
  const rng = mulberry32(seed)
  const n = features.length
  const model: SvmModel = { w, b, numClasses, dim }
  for (let epoch = 0; epoch < epochs; epoch++) {
    const order = seededShuffle(n, rng)
    const rate = lr / (1 + 0.3 * epoch)
    for (let ii = 0; ii < n; ii++) {
      const i = order[ii]
      const x = features[i]
      const y = labels[i]
      for (let c = 0; c < numClasses; c++) {
        let s = b[c]
        const wc = c * dim
        for (let d = 0; d < dim; d++) s += w[wc + d] * x[d]
        const t = c === y ? 1 : -1
        if (t * s < 1) {
          for (let d = 0; d < dim; d++) w[wc + d] += rate * t * x[d]
          b[c] += rate * t
        }
      }
    }
    onEpoch?.(epoch, model)
  }
  return model
}

/** SVM 打分：返回各类别原始分数（未归一化） */
export function svmScores(model: SvmModel, feature: Float32Array): Float32Array {
  const scores = new Float32Array(model.numClasses)
  for (let c = 0; c < model.numClasses; c++) {
    let s = model.b[c]
    const wc = c * model.dim
    for (let d = 0; d < model.dim; d++) s += model.w[wc + d] * feature[d]
    scores[c] = s
  }
  return scores
}

/** SVM 预测类别（取分数最高的类） */
export function predictSvm(model: SvmModel, feature: Float32Array): number {
  const scores = svmScores(model, feature)
  let best = 0
  for (let c = 1; c < model.numClasses; c++) {
    if (scores[c] > scores[best]) best = c
  }
  return best
}

/** softmax：把分数转成伪概率（仅用于展示置信度） */
export function softmax(scores: Float32Array): Float32Array {
  let max = -Infinity
  for (let i = 0; i < scores.length; i++) {
    if (scores[i] > max) max = scores[i]
  }
  let sum = 0
  const out = new Float32Array(scores.length)
  for (let i = 0; i < scores.length; i++) {
    out[i] = Math.exp(scores[i] - max)
    sum += out[i]
  }
  for (let i = 0; i < scores.length; i++) out[i] /= sum
  return out
}

// ==================== 视觉词典可视化 ====================

/**
 * 把视觉单词（128 维 SIFT 描述子 = 4×4 格 × 8 方向）反演成方向线段图，
 * 排列成网格拼图，直观展示词典学到的"纹理模式"
 * （浏览器内运行：依赖 canvas）
 */
export function visualizeVisualWords(
  centers: Float32Array[],
  bins = 8,
  wordSize = 26
): ImageData {
  const k = centers.length
  const cols = Math.ceil(Math.sqrt(k))
  const rows = Math.ceil(k / cols)
  const canvas = document.createElement('canvas')
  canvas.width = cols * wordSize
  canvas.height = rows * wordSize
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#0b1220'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.lineWidth = 1
  for (let i = 0; i < k; i++) {
    const ox = (i % cols) * wordSize
    const oy = Math.floor(i / cols) * wordSize
    ctx.strokeStyle = '#1f2937'
    ctx.strokeRect(ox + 0.5, oy + 0.5, wordSize - 1, wordSize - 1)
    const desc = centers[i]
    const cell = wordSize / 4 // 每个空间格 6.5px
    for (let cy = 0; cy < 4; cy++) {
      for (let cx = 0; cx < 4; cx++) {
        const cx0 = ox + cx * cell + cell / 2
        const cy0 = oy + cy * cell + cell / 2
        for (let b = 0; b < bins; b++) {
          const v = desc[(cy * 4 + cx) * bins + b]
          if (v < 0.02) continue
          const theta = (b * Math.PI * 2) / bins
          const len = v * cell * 0.55
          const dx = (Math.cos(theta) * len) / 2
          const dy = (Math.sin(theta) * len) / 2
          ctx.strokeStyle = 'rgba(96, 200, 255, 0.95)'
          ctx.beginPath()
          ctx.moveTo(cx0 - dx, cy0 - dy)
          ctx.lineTo(cx0 + dx, cy0 + dy)
          ctx.stroke()
        }
      }
    }
  }
  return ctx.getImageData(0, 0, canvas.width, canvas.height)
}
