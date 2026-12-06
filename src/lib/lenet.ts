/**
 * LeNet-5 纯 TypeScript 实现：前向 + 反向传播，浏览器内训练 MNIST 手写数字
 * 结构（经典 LeNet-5 简化版）：
 *   输入 28×28 → Conv5×5×6 → ReLU → AvgPool2×2 → Conv5×5×16 → ReLU → AvgPool2×2
 *   → FC 256→120 → ReLU → FC 120→84 → ReLU → FC 84→10 → Softmax
 * 说明：原版 LeNet-5 用 tanh 激活与带权池化，此处用 ReLU + 平均池化，
 *       训练更快更稳，结构骨架保持一致
 */
import { mulberry32 } from './classification'

/** LeNet-5 网络参数（全部一维 Float32Array，索引规则见各层实现注释） */
export interface LenetNet {
  /** conv1 权重：6 输出通道 × 1 输入通道 × 5×5，索引 [c][ci][ky][kx] */
  conv1W: Float32Array
  conv1B: Float32Array
  /** conv2 权重：16 输出通道 × 6 输入通道 × 5×5 */
  conv2W: Float32Array
  conv2B: Float32Array
  /** fc1：120 × 256（256 = 16×4×4 展平） */
  fc1W: Float32Array
  fc1B: Float32Array
  /** fc2：84 × 120 */
  fc2W: Float32Array
  fc2B: Float32Array
  /** fc3：10 × 84（输出 10 类得分） */
  fc3W: Float32Array
  fc3B: Float32Array
}

/** 前向传播缓存（反向传播需要中间激活值） */
export interface LenetCache {
  /** 输入（28×28，已归一化到 0-1） */
  x: Float32Array
  /** conv1 输出 6×24×24（ReLU 后） */
  c1Out: Float32Array
  /** pool1 输出 6×12×12 */
  p1Out: Float32Array
  /** conv2 输出 16×8×8（ReLU 后） */
  c2Out: Float32Array
  /** pool2 输出 16×4×4 */
  p2Out: Float32Array
  /** fc1 输出 120（ReLU 后） */
  f1Out: Float32Array
  /** fc2 输出 84 */
  f2Out: Float32Array
  /** softmax 概率 10 */
  probs: Float32Array
}

/** 反向传播梯度（与网络参数同构） */
export interface LenetGrads {
  conv1W: Float32Array
  conv1B: Float32Array
  conv2W: Float32Array
  conv2B: Float32Array
  fc1W: Float32Array
  fc1B: Float32Array
  fc2W: Float32Array
  fc2B: Float32Array
  fc3W: Float32Array
  fc3B: Float32Array
}

const C1 = 6
const C2 = 16
const F1 = 120
const F2 = 84
const F3 = 10

/** 创建网络：He 初始化卷积层（sqrt(2/fanIn)）、Xavier 初始化全连接层 */
export function createLenet(seed = 42): LenetNet {
  const rng = mulberry32(seed)
  const he = (fanIn: number) => Math.sqrt(2 / fanIn)
  const xavier = (fanIn: number, fanOut: number) => Math.sqrt(2 / (fanIn + fanOut))
  const fill = (len: number, scale: number) => {
    const a = new Float32Array(len)
    for (let i = 0; i < len; i++) a[i] = (rng() * 2 - 1) * scale
    return a
  }
  return {
    conv1W: fill(C1 * 1 * 25, he(25)),
    conv1B: new Float32Array(C1),
    conv2W: fill(C2 * C1 * 25, he(C1 * 25)),
    conv2B: new Float32Array(C2),
    fc1W: fill(F1 * 256, xavier(256, F1)),
    fc1B: new Float32Array(F1),
    fc2W: fill(F2 * F1, xavier(F1, F2)),
    fc2B: new Float32Array(F2),
    fc3W: fill(F3 * F2, xavier(F2, F3)),
    fc3B: new Float32Array(F3),
  }
}

/** 创建前向缓存对象（配合 lenetForward/lenetBackward 复用，避免反复分配） */
export function createLenetCache(): LenetCache {
  return {
    x: new Float32Array(28 * 28),
    c1Out: new Float32Array(C1 * 24 * 24),
    p1Out: new Float32Array(C1 * 12 * 12),
    c2Out: new Float32Array(C2 * 8 * 8),
    p2Out: new Float32Array(C2 * 4 * 4),
    f1Out: new Float32Array(F1),
    f2Out: new Float32Array(F2),
    probs: new Float32Array(F3),
  }
}

/** 创建梯度累积对象（训练批内累加前先清零） */
export function createLenetGrads(): LenetGrads {
  return {
    conv1W: new Float32Array(C1 * 1 * 25),
    conv1B: new Float32Array(C1),
    conv2W: new Float32Array(C2 * C1 * 25),
    conv2B: new Float32Array(C2),
    fc1W: new Float32Array(F1 * 256),
    fc1B: new Float32Array(F1),
    fc2W: new Float32Array(F2 * F1),
    fc2B: new Float32Array(F2),
    fc3W: new Float32Array(F3 * F2),
    fc3B: new Float32Array(F3),
  }
}

/**
 * 前向传播：28×28 输入 → 10 类概率
 * 卷积为 valid 模式（无填充），平均池化 2×2 步长 2
 */
export function lenetForward(net: LenetNet, cache: LenetCache, input: Float32Array): Float32Array {
  cache.x.set(input)
  const { conv1W, conv1B, conv2W, conv2B, fc1W, fc1B, fc2W, fc2B, fc3W, fc3B } = net
  const { c1Out, p1Out, c2Out, p2Out, f1Out, f2Out, probs } = cache

  // conv1: 1×28×28 → 6×24×24 + ReLU
  for (let c = 0; c < C1; c++) {
    for (let y = 0; y < 24; y++) {
      for (let x = 0; x < 24; x++) {
        let s = conv1B[c]
        for (let ky = 0; ky < 5; ky++) {
          const inRow = (y + ky) * 28 + x
          const wRow = c * 25 + ky * 5
          for (let kx = 0; kx < 5; kx++) {
            s += input[inRow + kx] * conv1W[wRow + kx]
          }
        }
        c1Out[(c * 24 + y) * 24 + x] = s > 0 ? s : 0
      }
    }
  }
  // pool1: 6×24×24 → 6×12×12（平均池化）
  for (let c = 0; c < C1; c++) {
    for (let y = 0; y < 12; y++) {
      for (let x = 0; x < 12; x++) {
        const o = (c * 12 + y) * 12 + x
        const i0 = (c * 24 + y * 2) * 24 + x * 2
        p1Out[o] =
          0.25 *
          (c1Out[i0] + c1Out[i0 + 1] + c1Out[i0 + 24] + c1Out[i0 + 25])
      }
    }
  }
  // conv2: 6×12×12 → 16×8×8 + ReLU
  for (let c = 0; c < C2; c++) {
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        let s = conv2B[c]
        for (let ci = 0; ci < C1; ci++) {
          for (let ky = 0; ky < 5; ky++) {
            const inRow = (ci * 12 + y + ky) * 12 + x
            const wRow = (c * C1 + ci) * 25 + ky * 5
            for (let kx = 0; kx < 5; kx++) {
              s += p1Out[inRow + kx] * conv2W[wRow + kx]
            }
          }
        }
        c2Out[(c * 8 + y) * 8 + x] = s > 0 ? s : 0
      }
    }
  }
  // pool2: 16×8×8 → 16×4×4
  for (let c = 0; c < C2; c++) {
    for (let y = 0; y < 4; y++) {
      for (let x = 0; x < 4; x++) {
        const o = (c * 4 + y) * 4 + x
        const i0 = (c * 8 + y * 2) * 8 + x * 2
        p2Out[o] =
          0.25 * (c2Out[i0] + c2Out[i0 + 1] + c2Out[i0 + 8] + c2Out[i0 + 9])
      }
    }
  }
  // fc1: 256 → 120 + ReLU
  for (let j = 0; j < F1; j++) {
    let s = fc1B[j]
    const w0 = j * 256
    for (let i = 0; i < 256; i++) s += p2Out[i] * fc1W[w0 + i]
    f1Out[j] = s > 0 ? s : 0
  }
  // fc2: 120 → 84 + ReLU
  for (let j = 0; j < F2; j++) {
    let s = fc2B[j]
    const w0 = j * F1
    for (let i = 0; i < F1; i++) s += f1Out[i] * fc2W[w0 + i]
    f2Out[j] = s > 0 ? s : 0
  }
  // fc3: 84 → 10 + softmax
  let maxS = -Infinity
  const logits = new Float32Array(F3)
  for (let j = 0; j < F3; j++) {
    let s = fc3B[j]
    const w0 = j * F2
    for (let i = 0; i < F2; i++) s += f2Out[i] * fc3W[w0 + i]
    logits[j] = s
    if (s > maxS) maxS = s
  }
  let sum = 0
  for (let j = 0; j < F3; j++) {
    probs[j] = Math.exp(logits[j] - maxS)
    sum += probs[j]
  }
  for (let j = 0; j < F3; j++) probs[j] /= sum
  return probs
}

/**
 * 反向传播：以交叉熵损失计算全部参数梯度（已按 batch 内单样本计）
 * @param label 真实类别（0-9）
 */
export function lenetBackward(net: LenetNet, cache: LenetCache, label: number, grads: LenetGrads): number {
  const { conv2W, fc1W, fc2W, fc3W } = net
  const { x, c1Out, p1Out, c2Out, p2Out, f1Out, f2Out, probs } = cache
  const { conv1W: g1w, conv1B: g1b, conv2W: g2w, conv2B: g2b, fc1W: gf1w, fc1B: gf1b, fc2W: gf2w, fc2B: gf2b, fc3W: gf3w, fc3B: gf3b } = grads

  const loss = -Math.log(Math.max(probs[label], 1e-12))
  const dF3 = new Float32Array(F3) // dL/dlogits = probs - onehot
  for (let j = 0; j < F3; j++) dF3[j] = probs[j] - (j === label ? 1 : 0)

  // fc3 梯度
  const dF2 = new Float32Array(F2)
  for (let j = 0; j < F3; j++) {
    gf3b[j] += dF3[j]
    const w0 = j * F2
    for (let i = 0; i < F2; i++) {
      gf3w[w0 + i] += dF3[j] * f2Out[i]
      dF2[i] += dF3[j] * fc3W[w0 + i]
    }
  }
  // fc2（ReLU）
  const dF1 = new Float32Array(F1)
  for (let i = 0; i < F2; i++) {
    if (f2Out[i] <= 0) {
      dF2[i] = 0
      continue
    }
    gf2b[i] += dF2[i]
    const w0 = i * F1
    for (let j = 0; j < F1; j++) {
      gf2w[w0 + j] += dF2[i] * f1Out[j]
      dF1[j] += dF2[i] * fc2W[w0 + j]
    }
  }
  // fc1（ReLU）→ dP2 (16×4×4)
  const dP2 = new Float32Array(C2 * 16)
  for (let i = 0; i < F1; i++) {
    if (f1Out[i] <= 0) {
      dF1[i] = 0
      continue
    }
    gf1b[i] += dF1[i]
    const w0 = i * 256
    for (let j = 0; j < 256; j++) {
      gf1w[w0 + j] += dF1[i] * p2Out[j]
      dP2[j] += dF1[i] * fc1W[w0 + j]
    }
  }
  // pool2 反向：dP2(16×4×4) → dC2(16×8×8)
  const dC2 = new Float32Array(C2 * 64)
  for (let c = 0; c < C2; c++) {
    for (let y = 0; y < 4; y++) {
      for (let xx = 0; xx < 4; xx++) {
        const v = 0.25 * dP2[(c * 4 + y) * 4 + xx]
        const i0 = (c * 8 + y * 2) * 8 + xx * 2
        dC2[i0] += v
        dC2[i0 + 1] += v
        dC2[i0 + 8] += v
        dC2[i0 + 9] += v
      }
    }
  }
  // conv2 反向（ReLU 掩码）→ dP1 (6×12×12)
  const dP1 = new Float32Array(C1 * 144)
  for (let c = 0; c < C2; c++) {
    for (let y = 0; y < 8; y++) {
      for (let xx = 0; xx < 8; xx++) {
        const oi = (c * 8 + y) * 8 + xx
        if (c2Out[oi] <= 0) continue
        const d = dC2[oi]
        g2b[c] += d
        for (let ci = 0; ci < C1; ci++) {
          for (let ky = 0; ky < 5; ky++) {
            const inRow = (ci * 12 + y + ky) * 12 + xx
            const wRow = (c * C1 + ci) * 25 + ky * 5
            for (let kx = 0; kx < 5; kx++) {
              g2w[wRow + kx] += d * p1Out[inRow + kx]
              dP1[inRow + kx] += d * conv2W[wRow + kx]
            }
          }
        }
      }
    }
  }
  // pool1 反向：dP1(6×12×12) → dC1(6×24×24)
  const dC1 = new Float32Array(C1 * 576)
  for (let c = 0; c < C1; c++) {
    for (let y = 0; y < 12; y++) {
      for (let xx = 0; xx < 12; xx++) {
        const v = 0.25 * dP1[(c * 12 + y) * 12 + xx]
        const i0 = (c * 24 + y * 2) * 24 + xx * 2
        dC1[i0] += v
        dC1[i0 + 1] += v
        dC1[i0 + 24] += v
        dC1[i0 + 25] += v
      }
    }
  }
  // conv1 反向（ReLU 掩码）
  for (let c = 0; c < C1; c++) {
    for (let y = 0; y < 24; y++) {
      for (let xx = 0; xx < 24; xx++) {
        const oi = (c * 24 + y) * 24 + xx
        if (c1Out[oi] <= 0) continue
        const d = dC1[oi]
        g1b[c] += d
        for (let ky = 0; ky < 5; ky++) {
          const inRow = (y + ky) * 28 + xx
          const wRow = c * 25 + ky * 5
          for (let kx = 0; kx < 5; kx++) {
            g1w[wRow + kx] += d * x[inRow + kx]
          }
        }
      }
    }
  }
  return loss
}

/** 清零梯度（每批开始前调用） */
export function lenetZeroGrads(grads: LenetGrads): void {
  grads.conv1W.fill(0)
  grads.conv1B.fill(0)
  grads.conv2W.fill(0)
  grads.conv2B.fill(0)
  grads.fc1W.fill(0)
  grads.fc1B.fill(0)
  grads.fc2W.fill(0)
  grads.fc2B.fill(0)
  grads.fc3W.fill(0)
  grads.fc3B.fill(0)
}

/** SGD 更新：w -= lr * grad（lr 已按 batch 大小折算） */
export function lenetUpdate(net: LenetNet, grads: LenetGrads, lr: number): void {
  const pairs: [Float32Array, Float32Array][] = [
    [net.conv1W, grads.conv1W],
    [net.conv1B, grads.conv1B],
    [net.conv2W, grads.conv2W],
    [net.conv2B, grads.conv2B],
    [net.fc1W, grads.fc1W],
    [net.fc1B, grads.fc1B],
    [net.fc2W, grads.fc2W],
    [net.fc2B, grads.fc2B],
    [net.fc3W, grads.fc3W],
    [net.fc3B, grads.fc3B],
  ]
  for (const [w, g] of pairs) {
    for (let i = 0; i < w.length; i++) w[i] -= lr * g[i]
  }
}

// ==================== Adam 优化器 ====================

/** Adam 优化器状态（一阶/二阶矩，与网络参数同构） */
export interface LenetAdam {
  m: Float32Array
  v: Float32Array
  /** 更新步数（用于偏差修正） */
  t: number
}

/** 创建 Adam 状态（把所有参数展平成两个大数组管理） */
export function createAdamState(net: LenetNet): LenetAdam {
  const len =
    net.conv1W.length +
    net.conv1B.length +
    net.conv2W.length +
    net.conv2B.length +
    net.fc1W.length +
    net.fc1B.length +
    net.fc2W.length +
    net.fc2B.length +
    net.fc3W.length +
    net.fc3B.length
  return { m: new Float32Array(len), v: new Float32Array(len), t: 0 }
}

/**
 * Adam 更新：m = β1m + (1-β1)g，v = β2v + (1-β2)g²，偏差修正后 w -= lr·m̂/(√v̂+ε)
 * 对初始化尺度不敏感，训练更稳定（默认 lr=0.003, β1=0.9, β2=0.999）
 */
export function lenetAdamUpdate(net: LenetNet, grads: LenetGrads, adam: LenetAdam, lr = 0.003): void {
  const pairs: [Float32Array, Float32Array][] = [
    [net.conv1W, grads.conv1W],
    [net.conv1B, grads.conv1B],
    [net.conv2W, grads.conv2W],
    [net.conv2B, grads.conv2B],
    [net.fc1W, grads.fc1W],
    [net.fc1B, grads.fc1B],
    [net.fc2W, grads.fc2W],
    [net.fc2B, grads.fc2B],
    [net.fc3W, grads.fc3W],
    [net.fc3B, grads.fc3B],
  ]
  const b1 = 0.9
  const b2 = 0.999
  const eps = 1e-8
  adam.t++
  const bc1 = 1 - Math.pow(b1, adam.t)
  const bc2 = 1 - Math.pow(b2, adam.t)
  let off = 0
  for (const [w, g] of pairs) {
    const m = adam.m
    const v = adam.v
    for (let i = 0; i < w.length; i++) {
      const gi = g[i]
      m[off + i] = b1 * m[off + i] + (1 - b1) * gi
      v[off + i] = b2 * v[off + i] + (1 - b2) * gi * gi
      w[i] -= (lr * (m[off + i] / bc1)) / (Math.sqrt(v[off + i] / bc2) + eps)
    }
    off += w.length
  }
}

/** 预测：输入 28×28 归一化像素，返回 10 类概率 */
export function lenetPredict(net: LenetNet, input: Float32Array): Float32Array {
  const cache = createLenetCache()
  return lenetForward(net, cache, input)
}

/** 评估：返回准确率与平均损失（输入为归一化样本数组 + 标签数组） */
export function lenetEvaluate(
  net: LenetNet,
  inputs: Float32Array[],
  labels: number[]
): { acc: number; loss: number } {
  let correct = 0
  let loss = 0
  const cache = createLenetCache()
  for (let i = 0; i < inputs.length; i++) {
    const probs = lenetForward(net, cache, inputs[i])
    let best = 0
    for (let c = 1; c < 10; c++) if (probs[c] > probs[best]) best = c
    if (best === labels[i]) correct++
    loss += -Math.log(Math.max(probs[labels[i]], 1e-12))
  }
  return { acc: correct / inputs.length, loss: loss / inputs.length }
}
