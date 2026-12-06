<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import AlgorithmPage from '@/components/AlgorithmPage.vue'
import ParamSlider from '@/components/ParamSlider.vue'
import { getAlgorithm } from '@/config/algorithms'
import {
  binToImageData,
  enhanceGabor,
  estimateOrientation,
  extractMinutiae,
  grayToImageData,
  matchMinutiae,
  removeSpurs,
  syntheticFingerprint,
  thinZhangSuen,
  thresholdGlobal,
  type Minutia,
  type MinutiaeMatch,
  type OrientationField,
} from '@/lib/fingerprint'

const meta = getAlgorithm('fingerprint-recognition')!

const W = 160
const H = 160
const SCALE = 2

type SubTab = 'pipeline' | 'match'
const subTab = ref<SubTab>('pipeline')

interface PipeResult {
  gray: Uint8ClampedArray
  field: OrientationField
  gabor: Uint8ClampedArray
  bin: Uint8Array
  skel: Uint8Array
  mins: Minutia[]
}

function ctxOf(cv: HTMLCanvasElement): CanvasRenderingContext2D {
  return cv.getContext('2d', { willReadFrequently: true })!
}

/** 完整管线：方向场 → Gabor → 二值化 → 细化 → 毛刺剔除 → 细节点 */
function computePipe(p: {
  seed: number
  rotation?: number
  noiseSeed?: number
  lambda?: number
  noiseLevel?: number
  breakLevel?: number
}): PipeResult {
  const gray = syntheticFingerprint({
    w: W,
    h: H,
    seed: p.seed,
    rotation: p.rotation ?? 0,
    ...(p.noiseSeed !== undefined ? { noiseSeed: p.noiseSeed } : {}),
    lambda: p.lambda ?? 11,
    noiseLevel: p.noiseLevel ?? 0.025,
    breakLevel: p.breakLevel ?? 0.32,
  })
  const field = estimateOrientation(gray, W, H, 8)
  const gabor = enhanceGabor(gray, W, H, field, p.lambda ?? 11)
  const bin = thresholdGlobal(gabor, W, H, 128)
  const skel = removeSpurs(thinZhangSuen(bin, W, H), W, H, 6, 4)
  const mins = extractMinutiae(skel, W, H, field)
  return { gray, field, gabor, bin, skel, mins }
}

/** 把灰度/二值图放大 2 倍绘制（像素风格，关闭平滑） */
function drawScaled(cv: HTMLCanvasElement, data: ImageData, w: number, h: number) {
  cv.width = w * SCALE
  cv.height = h * SCALE
  const ctx = ctxOf(cv)
  const tmp = document.createElement('canvas')
  tmp.width = w
  tmp.height = h
  tmp.getContext('2d')!.putImageData(data, 0, 0)
  ctx.imageSmoothingEnabled = false
  ctx.drawImage(tmp, 0, 0, w * SCALE, h * SCALE)
}

function drawGrayCv(cv: HTMLCanvasElement, gray: Uint8ClampedArray) {
  drawScaled(cv, grayToImageData(gray, W, H), W, H)
}

function drawBinCv(cv: HTMLCanvasElement, bin: Uint8Array) {
  drawScaled(cv, binToImageData(bin, W, H), W, H)
}

/** 方向场覆盖：灰度底图 + 每块一条按方向着色的线段（HSV 色相 = 方向角） */
function drawFieldCv(cv: HTMLCanvasElement, gray: Uint8ClampedArray, field: OrientationField) {
  drawGrayCv(cv, gray)
  const ctx = ctxOf(cv)
  const len = field.block * 0.8 * SCALE
  for (let by = 0; by < field.bh; by++) {
    for (let bx = 0; bx < field.bw; bx++) {
      const a = field.angles[by * field.bw + bx]
      const cx = (bx * field.block + field.block / 2) * SCALE
      const cy = (by * field.block + field.block / 2) * SCALE
      ctx.strokeStyle = `hsl(${(a * 180) / Math.PI} 85% 45%)`
      ctx.lineWidth = 2
      ctx.beginPath()
      ctx.moveTo(cx - (Math.cos(a) * len) / 2, cy - (Math.sin(a) * len) / 2)
      ctx.lineTo(cx + (Math.cos(a) * len) / 2, cy + (Math.sin(a) * len) / 2)
      ctx.stroke()
    }
  }
}

/** 细节点标记：骨架底图 + 端点红圆/分叉蓝圆 + 方向短线 */
function drawMinsCv(cv: HTMLCanvasElement, skel: Uint8Array, mins: Minutia[]) {
  drawBinCv(cv, skel)
  const ctx = ctxOf(cv)
  for (const m of mins) {
    const x = m.x * SCALE
    const y = m.y * SCALE
    ctx.fillStyle = m.type === 0 ? '#ef4444' : '#3b82f6'
    ctx.beginPath()
    ctx.arc(x, y, 3.5, 0, Math.PI * 2)
    ctx.fill()
    ctx.strokeStyle = m.type === 0 ? '#ef4444' : '#3b82f6'
    ctx.lineWidth = 1.5
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(x + Math.cos(m.angle) * 9, y + Math.sin(m.angle) * 9)
    ctx.stroke()
  }
}

// ==================== 管线 Tab ====================

const fpGrayCv = ref<HTMLCanvasElement | null>(null)
const fpFieldCv = ref<HTMLCanvasElement | null>(null)
const fpGaborCv = ref<HTMLCanvasElement | null>(null)
const fpBinCv = ref<HTMLCanvasElement | null>(null)
const fpSkelCv = ref<HTMLCanvasElement | null>(null)
const fpMinCv = ref<HTMLCanvasElement | null>(null)

const lam = ref(11)
const noise = ref(0.025)
const breakLevel = ref(0.32)
const seed = ref(2024)
const pipe = ref<PipeResult | null>(null)

const pipeStats = computed(() => {
  const p = pipe.value
  if (!p) return '运行中…'
  const ends = p.mins.filter((m) => m.type === 0).length
  const bifs = p.mins.length - ends
  return `共 ${p.mins.length} 个细节点（端点 ${ends} · 分叉 ${bifs}）`
})

function drawPipeline() {
  const p = pipe.value
  if (!p) return
  if (fpGrayCv.value) drawGrayCv(fpGrayCv.value, p.gray)
  if (fpFieldCv.value) drawFieldCv(fpFieldCv.value, p.gray, p.field)
  if (fpGaborCv.value) drawGrayCv(fpGaborCv.value, p.gabor)
  if (fpBinCv.value) drawBinCv(fpBinCv.value, p.bin)
  if (fpSkelCv.value) drawBinCv(fpSkelCv.value, p.skel)
  if (fpMinCv.value) drawMinsCv(fpMinCv.value, p.skel, p.mins)
}

function runPipeline() {
  pipe.value = computePipe({ seed: seed.value, lambda: lam.value, noiseLevel: noise.value, breakLevel: breakLevel.value })
  drawPipeline()
}

function regenerateSeed() {
  seed.value = Math.floor(Math.random() * 1e9)
  runPipeline()
}

let pipeTimer: number | null = null
watch([lam, noise, breakLevel], () => {
  if (pipeTimer !== null) window.clearTimeout(pipeTimer)
  pipeTimer = window.setTimeout(runPipeline, 120)
})

// ==================== 匹配 Tab ====================

const rotDeg = ref(15)
const B_SEEDS = [7777, 555, 1234, 9999]
const bSeedIdx = ref(0)

const matchA = ref<PipeResult | null>(null)
const matchA2 = ref<PipeResult | null>(null)
const matchB = ref<PipeResult | null>(null)
const matchSame = ref<MinutiaeMatch | null>(null)
const matchDiff = ref<MinutiaeMatch | null>(null)
const matchSameCv = ref<HTMLCanvasElement | null>(null)
const matchDiffCv = ref<HTMLCanvasElement | null>(null)

const sameStats = computed(() => {
  const m = matchSame.value
  const a = matchA.value
  const b = matchA2.value
  if (!m || !a || !b) return { text: '', cls: '' }
  const denom = Math.min(a.mins.length, b.mins.length)
  const estDeg = (m.rotation * 57.3).toFixed(1)
  const ok = m.score >= 0.5
  return {
    text: `分数 = 一致对数 / min(n₁,n₂) = ${m.pairs.length} / ${denom} = ${m.score.toFixed(3)} · 一致 ${m.pairs.length} 对 · 估计旋转 ${estDeg}°（真实 ${rotDeg.value}°）`,
    cls: ok ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700',
    decision: ok ? '判定：同一枚指纹 ✓' : '判定：不同指纹 ✗',
  }
})

const diffStats = computed(() => {
  const m = matchDiff.value
  const a = matchA.value
  const b = matchB.value
  if (!m || !a || !b) return { text: '', cls: '' }
  const denom = Math.min(a.mins.length, b.mins.length)
  const ok = m.score >= 0.5
  return {
    text: `分数 = 一致对数 / min(n₁,n₂) = ${m.pairs.length} / ${denom} = ${m.score.toFixed(3)} · 一致 ${m.pairs.length} 对 · 估计旋转 ${(m.rotation * 57.3).toFixed(1)}°`,
    cls: ok ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700',
    decision: ok ? '判定：同一枚指纹 ✓' : '判定：不同指纹 ✗',
  }
})

function samePct(): number {
  return Math.min(1, matchSame.value?.score ?? 0) * 100
}

function diffPct(): number {
  return Math.min(1, matchDiff.value?.score ?? 0) * 100
}

/** 合并匹配画布：背景=模板骨架+空心细节点，前景=待匹配细节点（变换后实心），绿线=一致匹配对 */
function drawMatchCv(cv: HTMLCanvasElement, bg: PipeResult, otherMins: Minutia[], m: MinutiaeMatch) {
  drawBinCv(cv, bg.skel)
  const ctx = ctxOf(cv)
  const cosR = Math.cos(m.rotation)
  const sinR = Math.sin(m.rotation)
  // 背景细节点（空心）
  for (const n of bg.mins) {
    ctx.strokeStyle = n.type === 0 ? '#ef4444' : '#3b82f6'
    ctx.lineWidth = 1.5
    ctx.beginPath()
    ctx.arc(n.x * SCALE, n.y * SCALE, 4.5, 0, Math.PI * 2)
    ctx.stroke()
  }
  // 待匹配细节点（变换后实心）
  const qs: { x: number; y: number }[] = []
  for (const o of otherMins) {
    const qx = cosR * o.x - sinR * o.y + m.tx
    const qy = sinR * o.x + cosR * o.y + m.ty
    qs.push({ x: qx, y: qy })
    ctx.fillStyle = o.type === 0 ? '#fca5a5' : '#93c5fd'
    ctx.beginPath()
    ctx.arc(qx * SCALE, qy * SCALE, 3.5, 0, Math.PI * 2)
    ctx.fill()
  }
  // 一致匹配连线
  ctx.strokeStyle = '#16a34a'
  ctx.lineWidth = 1.5
  for (const [a, b] of m.pairs) {
    const q = qs[a]
    const n = bg.mins[b]
    ctx.beginPath()
    ctx.moveTo(q.x * SCALE, q.y * SCALE)
    ctx.lineTo(n.x * SCALE, n.y * SCALE)
    ctx.stroke()
  }
}

function drawMatches() {
  const same = matchSame.value
  const diff = matchDiff.value
  if (same && matchA2.value && matchA.value && matchSameCv.value) {
    drawMatchCv(matchSameCv.value, matchA2.value, matchA.value.mins, same)
  }
  if (diff && matchB.value && matchA.value && matchDiffCv.value) {
    drawMatchCv(matchDiffCv.value, matchB.value, matchA.value.mins, diff)
  }
}

function runMatch() {
  const rot = (rotDeg.value * Math.PI) / 180
  // A：模板指纹；A'：同一枚指纹旋转 + 不同传感器噪声（模拟重新采集）；B：另一枚指纹
  matchA.value = computePipe({ seed: 2024 })
  matchA2.value = computePipe({ seed: 2024, rotation: rot, noiseSeed: 99 })
  matchB.value = computePipe({ seed: B_SEEDS[bSeedIdx.value] })
  matchSame.value = matchMinutiae(matchA.value.mins, matchA2.value.mins)
  matchDiff.value = matchMinutiae(matchA.value.mins, matchB.value.mins)
  drawMatches()
}

function cycleB() {
  bSeedIdx.value = (bSeedIdx.value + 1) % B_SEEDS.length
}

let matchTimer: number | null = null
watch([rotDeg, bSeedIdx], () => {
  if (matchTimer !== null) window.clearTimeout(matchTimer)
  matchTimer = window.setTimeout(runMatch, 150)
})

async function onDemoMounted() {
  await nextTick()
  runPipeline()
  runMatch()
}

onBeforeUnmount(() => {
  if (pipeTimer !== null) window.clearTimeout(pipeTimer)
  if (matchTimer !== null) window.clearTimeout(matchTimer)
})

// ==================== 代码块（数据与代码 Tab） ====================

const synthCode = `// 合成指纹：脊线 = 相位模型 cos(k·(r + bend·cosα)) 的等值线
// r、α 为相对核心点的极坐标，k = 2π/λ（λ 为脊线周期）
let phase = k * (r + bendPx * Math.cos(alpha)
                 + quadPx * Math.cos(2 * alpha + quadPhase))
phase += phaseNoise(mx, my) * 0.8           // 平滑相位扰动（脊线自然弯曲）
let v = 0.5 + 0.5 * Math.cos(phase)         // 1=脊线 0=谷线
if (breakField(mx, my) > breakThr && v > 0.5) v = 0.18  // 随机断纹
// 旋转版本：图像坐标 → 模型坐标（绕中心反向旋转），纹型随旋转保持一致`

const fieldCode = `// 方向场：Sobel 梯度 → 块内结构张量 → 主方向
const gx = (gray[row + x + 1] - gray[row + x - 1]) * 0.5
const gy = (gray[row + w + x] - gray[row - w + x]) * 0.5
gxx[idx] += gx * gx;  gyy[idx] += gy * gy;  gxy[idx] += gx * gy
// 结构张量 [[ΣGx² ΣGxGy],[ΣGxGy ΣGy²]] 的主方向 = 梯度方向
// 脊线方向与梯度垂直：
let a = 0.5 * Math.atan2(2 * gxy[i], gxx[i] - gyy[i]) + Math.PI / 2
// 对 cos2θ / sin2θ 做 3×3 平滑，避免 π/0 角度跳变`

const gaborCode = `// Gabor 增强：16 个离散方向的偶对称带通核，去直流
// 核沿「梯度方向」（垂直脊线）振荡 → 对脊线频率带通放大
const xr = xx * cosT + yy * sinT       // 旋转到核坐标系
const g = Math.exp(-(xr * xr + yr * yr) / sig2)
        * Math.cos((2 * Math.PI * xr) / lambda)
kern[i] -= mean                        // 去直流分量 → 纯带通
// 每块按其方向取相邻两个核线性插值（避免方向量化伪影），
// 卷积输出 = 128 + 1.8 × 带通响应`

const minutiaeCode = `// 细节点：对骨架前景像素计算 Crossing Number
// CN = 0.5·Σ|P(i+1) − P(i)|：CN=1 端点，CN=2 内部点，CN=3 分叉点
for (let i = 0; i < 8; i++) cn += Math.abs(n[(i + 1) % 8] - n[i])
cn >>= 1
if (cn !== 1 && cn !== 3) continue
// 方向：端点沿骨架行走 8 步取连续方向；
// 分叉点对三支臂各走 4 步，取夹角最小的两支平均（Y 型前向）`

const matchCode = `// 匹配：枚举参考点对 (i,j) 估计刚体变换（旋转 + 平移）
let d = m2[j].angle - m1[i].angle      // 角度按模 π 比较（脊线无正反）
const tx = m2[j].x - (cosR * m1[i].x - sinR * m1[i].y)
const ty = m2[j].y - (sinR * m1[i].x + cosR * m1[i].y)
// 变换 m1 后贪心搜索 m2 中 距离 ≤ 6px 且角度差 ≤ 30° 的一致点
// 分数 = 一致对数 / min(n1, n2)，取分数最高的对齐方案
// 最后在最优解附近微调：旋转 ±10°（2° 步长）、平移 ±4px（2px 步长）`
</script>

<template>
  <AlgorithmPage :meta="meta">
    <!-- ============ 演示 ============ -->
    <template #demo>
      <div class="space-y-4" @vue:mounted="onDemoMounted">
        <!-- 子页切换 -->
        <div class="card flex flex-wrap items-center gap-2 p-3">
          <span class="mr-1 text-xs font-medium text-stone-500">选择内容：</span>
          <button
            type="button"
            class="cursor-pointer rounded-lg px-3 py-1.5 text-sm font-medium transition-colors"
            :class="subTab === 'pipeline' ? 'bg-brand-600 text-white' : 'bg-stone-100 text-stone-600 hover:bg-stone-200'"
            @click="subTab = 'pipeline'"
          >
            全管线分步演示
          </button>
          <button
            type="button"
            class="cursor-pointer rounded-lg px-3 py-1.5 text-sm font-medium transition-colors"
            :class="subTab === 'match' ? 'bg-brand-600 text-white' : 'bg-stone-100 text-stone-600 hover:bg-stone-200'"
            @click="subTab = 'match'"
          >
            细节点匹配（同指纹 vs 异指纹）
          </button>
        </div>

        <!-- ===== 全管线 ===== -->
        <div v-if="subTab === 'pipeline'" class="space-y-4">
          <div class="card space-y-3 p-4">
            <div class="flex flex-wrap items-center gap-4">
              <h3 class="text-sm font-semibold text-ink">合成指纹参数（改动即重新运行全管线）</h3>
              <button
                type="button"
                class="cursor-pointer rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-brand-700"
                @click="regenerateSeed"
              >
                换个指纹（随机种子）
              </button>
              <span class="font-mono text-xs text-stone-400">seed = {{ seed }}</span>
            </div>
            <div class="grid gap-4 sm:grid-cols-3">
              <ParamSlider v-model="lam" label="脊线周期 λ" :min="7" :max="12" :step="1" unit=" px" />
              <ParamSlider v-model="noise" label="传感器噪声" :min="0" :max="0.08" :step="0.005" />
              <ParamSlider v-model="breakLevel" label="断纹强度" :min="0" :max="0.5" :step="0.01" />
            </div>
            <p class="text-xs text-stone-500">
              脊线 = 相位模型 cos(k·(r + bend·cosα)) 的等值线；断纹把局部脊线压回谷线（制造真实指纹的疤痕与断裂）；噪声模拟采集传感器。增大断纹强度会制造更多端点。
            </p>
          </div>

          <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div class="card space-y-2 p-4">
              <h3 class="text-sm font-semibold text-ink">① 合成指纹（灰度）</h3>
              <canvas ref="fpGrayCv" class="mx-auto rounded ring-1 ring-stone-200" />
              <p class="text-center text-xs text-stone-500">160×160，脊线亮、谷线暗，随机断纹与噪声已叠加</p>
            </div>
            <div class="card space-y-2 p-4">
              <h3 class="text-sm font-semibold text-ink">② 方向场估计（Sobel + 结构张量）</h3>
              <canvas ref="fpFieldCv" class="mx-auto rounded ring-1 ring-stone-200" />
              <p class="text-center text-xs text-stone-500">每 8×8 块一条线段，颜色（HSV 色相）表示脊线方向角</p>
            </div>
            <div class="card space-y-2 p-4">
              <h3 class="text-sm font-semibold text-ink">③ Gabor 增强</h3>
              <canvas ref="fpGaborCv" class="mx-auto rounded ring-1 ring-stone-200" />
              <p class="text-center text-xs text-stone-500">16 方向带通核按方向场卷积，脊线对比度显著增强</p>
            </div>
            <div class="card space-y-2 p-4">
              <h3 class="text-sm font-semibold text-ink">④ 二值化（全局阈值）</h3>
              <canvas ref="fpBinCv" class="mx-auto rounded ring-1 ring-stone-200" />
              <p class="text-center text-xs text-stone-500">Gabor 输出为零均值带通结果，阈值 128 分离脊线/谷线</p>
            </div>
            <div class="card space-y-2 p-4">
              <h3 class="text-sm font-semibold text-ink">⑤ 细化（Zhang-Suen + 毛刺剔除）</h3>
              <canvas ref="fpSkelCv" class="mx-auto rounded ring-1 ring-stone-200" />
              <p class="text-center text-xs text-stone-500">迭代删除边界像素得到单像素骨架，再剔除长度 ≤6px 的毛刺</p>
            </div>
            <div class="card space-y-2 p-4">
              <h3 class="text-sm font-semibold text-ink">⑥ 细节点提取（Crossing Number）</h3>
              <canvas ref="fpMinCv" class="mx-auto rounded ring-1 ring-stone-200" />
              <p class="text-center text-xs text-stone-500">
                红 = 端点（CN=1）· 蓝 = 分叉（CN=3）· 短线为细节点方向
              </p>
              <p class="rounded-lg bg-stone-50 py-1 text-center font-mono text-xs text-stone-700">{{ pipeStats }}</p>
            </div>
          </div>
        </div>

        <!-- ===== 匹配 ===== -->
        <div v-else class="space-y-4">
          <div class="card space-y-3 p-4">
            <div class="flex flex-wrap items-center gap-4">
              <h3 class="text-sm font-semibold text-ink">细节点匹配演示</h3>
              <div class="w-48">
                <ParamSlider v-model="rotDeg" label="A' 旋转角度" :min="5" :max="40" :step="1" unit="°" />
              </div>
              <button
                type="button"
                class="cursor-pointer rounded-lg bg-stone-100 px-3 py-1.5 text-sm text-stone-600 transition-colors hover:bg-stone-200"
                @click="cycleB"
              >
                换个指纹 B（seed = {{ B_SEEDS[bSeedIdx] }}）
              </button>
            </div>
            <p class="text-xs text-stone-500">
              A = 模板指纹；A' = 同一枚指纹旋转 {{ rotDeg }}° 并叠加不同传感器噪声（模拟重新采集）；B = 另一枚指纹。
              匹配器枚举参考点对估计旋转平移，统计几何一致（距离 ≤ 6px、角度差 ≤ 30°）的细节点对数并打分，阈值 0.5。
            </p>
          </div>

          <div class="grid gap-4 lg:grid-cols-2">
            <div class="card space-y-3 p-4">
              <h3 class="text-sm font-semibold text-ink">A ↔ A'（同一枚指纹）</h3>
              <canvas ref="matchSameCv" class="mx-auto rounded ring-1 ring-stone-200" />
              <p class="text-center text-xs text-stone-500">
                背景 = A' 骨架与细节点（空心）；前景 = A 的细节点按估计的旋转平移变换后（实心）；绿线 = 一致匹配对
              </p>
              <div class="relative h-3 w-full rounded-full bg-stone-100">
                <div class="h-full rounded-full bg-brand-600 transition-all" :style="{ width: `${samePct()}%` }" />
                <div class="absolute -bottom-1 -top-1 left-1/2 w-0.5 bg-rose-500" />
              </div>
              <div class="flex justify-between font-mono text-[10px] text-stone-400">
                <span>0</span>
                <span class="text-rose-500">阈值 0.5</span>
                <span>1</span>
              </div>
              <p class="rounded-lg p-2 text-center text-xs font-medium" :class="sameStats.cls">
                {{ sameStats.decision }} · {{ sameStats.text }}
              </p>
            </div>

            <div class="card space-y-3 p-4">
              <h3 class="text-sm font-semibold text-ink">A ↔ B（不同指纹）</h3>
              <canvas ref="matchDiffCv" class="mx-auto rounded ring-1 ring-stone-200" />
              <p class="text-center text-xs text-stone-500">
                背景 = B 骨架与细节点（空心）；前景 = A 的细节点按估计的旋转平移变换后（实心）；绿线 = 偶然一致的匹配对
              </p>
              <div class="relative h-3 w-full rounded-full bg-stone-100">
                <div class="h-full rounded-full bg-stone-400 transition-all" :style="{ width: `${diffPct()}%` }" />
                <div class="absolute -bottom-1 -top-1 left-1/2 w-0.5 bg-rose-500" />
              </div>
              <div class="flex justify-between font-mono text-[10px] text-stone-400">
                <span>0</span>
                <span class="text-rose-500">阈值 0.5</span>
                <span>1</span>
              </div>
              <p class="rounded-lg p-2 text-center text-xs font-medium" :class="diffStats.cls">
                {{ diffStats.decision }} · {{ diffStats.text }}
              </p>
            </div>
          </div>
        </div>
      </div>
    </template>

    <!-- ============ 过程 ============ -->
    <template #process>
      <div class="space-y-5">
        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">指纹识别全管线</h2>
          <div class="flex flex-wrap items-center gap-1.5 text-xs">
            <template v-for="(s, i) in ['合成指纹', '方向场估计（Sobel + 结构张量）', 'Gabor 增强', '二值化', '细化（Zhang-Suen + 毛刺剔除）', '细节点提取（Crossing Number）', '细节点匹配（旋转平移对齐 + 一致计数）']" :key="s">
              <span v-if="i > 0" class="text-stone-400">→</span>
              <span class="rounded-lg bg-teal-50 px-2.5 py-1.5 font-medium text-teal-700">{{ s }}</span>
            </template>
          </div>
          <p class="mt-3 text-sm leading-relaxed text-stone-600">
            指纹识别是应用最广的生物特征识别技术。核心思路是<b>细节点匹配</b>：指纹的个体差异主要体现在脊线的<b>端点</b>与<b>分叉点</b>（二级特征）上。
            管线前半段是图像处理——方向场估计脊线走向，Gabor 带通滤波沿垂直脊线方向放大脊线频率成分（去噪增强），
            二值化后 Zhang-Suen 细化把脊线收敛为单像素骨架，再用 Crossing Number 在骨架上找出端点（CN=1）与分叉点（CN=3）；
            后半段是几何匹配——枚举参考点对估计旋转平移，统计几何一致的细节点对数并打分，超过阈值判为同一枚指纹。
          </p>
        </div>
        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">为什么需要方向场与 Gabor 增强？</h2>
          <p class="text-sm leading-relaxed text-stone-600">
            指纹图本质是<b>方向性纹理</b>。直接二值化会被传感器噪声、断纹、汗孔严重干扰；而 Gabor 核只有沿<b>垂直脊线方向</b>振荡时，
            才恰好与脊线的周期信号共振（带通放大），在脊线方向上则只做平滑——这正是「顺着纹理增强、垂直纹理抑制」的直觉。
            演示页中对比「② 方向场」与「③ Gabor 增强」两步可以直观看到：模糊断裂的脊线在增强后重新连成清晰、连续的条纹。
            匹配环节的真实数据还会加入旋转平移不变性——演示页的 A' 就是旋转 15° 后的同一枚指纹，匹配器需要在不知道旋转量的情况下自动对齐。
          </p>
        </div>
      </div>
    </template>

    <!-- ============ 数据与代码 ============ -->
    <template #code>
      <div class="space-y-4">
        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">合成指纹：脊线相位模型（lib/fingerprint.ts）</h2>
          <pre class="overflow-x-auto rounded-lg bg-stone-900 p-4 text-xs leading-relaxed text-stone-100">{{ synthCode }}</pre>
        </div>
        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">方向场估计：Sobel + 结构张量（lib/fingerprint.ts）</h2>
          <pre class="overflow-x-auto rounded-lg bg-stone-900 p-4 text-xs leading-relaxed text-stone-100">{{ fieldCode }}</pre>
        </div>
        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">Gabor 带通增强（lib/fingerprint.ts）</h2>
          <pre class="overflow-x-auto rounded-lg bg-stone-900 p-4 text-xs leading-relaxed text-stone-100">{{ gaborCode }}</pre>
        </div>
        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">细节点提取：Crossing Number（lib/fingerprint.ts）</h2>
          <pre class="overflow-x-auto rounded-lg bg-stone-900 p-4 text-xs leading-relaxed text-stone-100">{{ minutiaeCode }}</pre>
        </div>
        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">细节点匹配：参考点对 + 一致计数（lib/fingerprint.ts）</h2>
          <pre class="overflow-x-auto rounded-lg bg-stone-900 p-4 text-xs leading-relaxed text-stone-100">{{ matchCode }}</pre>
        </div>
      </div>
    </template>
  </AlgorithmPage>
</template>
