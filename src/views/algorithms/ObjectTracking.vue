<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import AlgorithmPage from '@/components/AlgorithmPage.vue'
import ParamSlider from '@/components/ParamSlider.vue'
import { getAlgorithm } from '@/config/algorithms'
import {
  genMotionSequence,
  grayToImageData,
  harrisPoints,
  lucasKanade,
  trackTemplate,
  type FlowPoint,
  type MotionSequence,
} from '@/lib/tracking'

const meta = getAlgorithm('object-tracking')!

const SCALE = 1.5

type SubTab = 'optical' | 'template'
const subTab = ref<SubTab>('optical')

function ctxOf(cv: HTMLCanvasElement): CanvasRenderingContext2D {
  return cv.getContext('2d', { willReadFrequently: true })!
}

function median(v: number[]): number {
  const s = [...v].sort((a, b) => a - b)
  return s[s.length >> 1]
}

/** 灰度帧放大绘制（关闭平滑） */
function drawGrayFrame(cv: HTMLCanvasElement, gray: Uint8ClampedArray, w: number, h: number) {
  cv.width = Math.round(w * SCALE)
  cv.height = Math.round(h * SCALE)
  const ctx = ctxOf(cv)
  const tmp = document.createElement('canvas')
  tmp.width = w
  tmp.height = h
  tmp.getContext('2d')!.putImageData(grayToImageData(gray, w, h), 0, 0)
  ctx.imageSmoothingEnabled = false
  ctx.drawImage(tmp, 0, 0, cv.width, cv.height)
}

// ==================== 合成序列 + 播放控制 ====================

const seq: MotionSequence = genMotionSequence()
const frameIdx = ref(0)
const playing = ref(false)
let timer: number | null = null

function drawCurrent() {
  if (subTab.value === 'optical') drawOptical()
  else drawTemplate()
}

function togglePlay() {
  if (playing.value) {
    playing.value = false
    if (timer !== null) window.clearInterval(timer)
    timer = null
    return
  }
  playing.value = true
  timer = window.setInterval(() => {
    if (frameIdx.value >= seq.frames - 1) {
      frameIdx.value = 0
    } else {
      frameIdx.value++
    }
    drawCurrent()
  }, 120)
}

function stepFrame(dir: number) {
  playing.value = false
  if (timer !== null) window.clearInterval(timer)
  timer = null
  frameIdx.value = Math.max(0, Math.min(seq.frames - 1, frameIdx.value + dir))
  drawCurrent()
}

// ==================== 光流 Tab ====================

const otFrameCv = ref<HTMLCanvasElement | null>(null)

const otPts: FlowPoint[][] = []
const otBox: { x: number; y: number }[] = []
const otErr: number[] = []
const otVersion = ref(0)

/** 预计算 30 帧光流接力：Harris 角点 → 逐帧 LK → 框内点中位位移更新跟踪框 */
function runOpticalPrecompute() {
  otPts.length = 0
  otBox.length = 0
  otErr.length = 0
  let cur = harrisPoints(seq.grays[0], seq.w, seq.h, { max: 150 })
  let bx = seq.gt[0].x
  let by = seq.gt[0].y
  otPts.push(cur.map((p) => ({ ...p, u: 0, v: 0 })))
  otBox.push({ x: bx, y: by })
  otErr.push(0)
  for (let t = 1; t < seq.frames; t++) {
    const fl = lucasKanade(seq.grays[t - 1], seq.grays[t], seq.w, seq.h, cur)
    const inB = fl.filter((f) => f.x >= bx - 2 && f.x < bx + seq.tplSize + 2 && f.y >= by - 2 && f.y < by + seq.tplSize + 2)
    if (inB.length >= 8) {
      bx += median(inB.map((f) => f.u))
      by += median(inB.map((f) => f.v))
    }
    cur = fl
    otPts.push(fl)
    otBox.push({ x: bx, y: by })
    otErr.push(Math.hypot(bx - seq.gt[t].x, by - seq.gt[t].y))
  }
  otVersion.value++
}

const otStats = computed(() => {
  void otVersion.value
  const err = otErr[frameIdx.value] ?? 0
  const pts = otPts[frameIdx.value]?.length ?? 0
  return `第 ${frameIdx.value} 帧 · 跟踪点 ${pts} 个 · 框中心误差 ${err.toFixed(1)}px（共 30 帧，平均 ${(otErr.reduce((a, b) => a + b, 0) / otErr.length).toFixed(2)}px）`
})

function drawOptical() {
  const cv = otFrameCv.value
  if (!cv || otPts.length === 0) return
  const t = frameIdx.value
  drawGrayFrame(cv, seq.grays[t], seq.w, seq.h)
  const ctx = ctxOf(cv)
  const pts = otPts[t]
  // 光流箭头（红）：从上一帧位置指向当前帧位置（放大 3 倍）
  ctx.strokeStyle = '#ef4444'
  ctx.lineWidth = 1.2
  for (const p of pts) {
    const x = p.x * SCALE
    const y = p.y * SCALE
    ctx.beginPath()
    ctx.moveTo(x - p.u * 3 * SCALE, y - p.v * 3 * SCALE)
    ctx.lineTo(x, y)
    ctx.stroke()
  }
  // 角点（绿）
  ctx.fillStyle = '#16a34a'
  for (const p of pts) {
    ctx.fillRect(p.x * SCALE - 1.5, p.y * SCALE - 1.5, 3, 3)
  }
  // 跟踪框（蓝实线）vs GT（玫红虚线）
  const b = otBox[t]
  ctx.strokeStyle = '#2563eb'
  ctx.lineWidth = 2
  ctx.strokeRect(b.x * SCALE, b.y * SCALE, seq.tplSize * SCALE, seq.tplSize * SCALE)
  ctx.strokeStyle = '#f43f5e'
  ctx.lineWidth = 1.5
  ctx.setLineDash([5, 4])
  ctx.strokeRect(seq.gt[t].x * SCALE, seq.gt[t].y * SCALE, seq.tplSize * SCALE, seq.tplSize * SCALE)
  ctx.setLineDash([])
}

// ==================== 模板匹配 Tab ====================

const tpFrameCv = ref<HTMLCanvasElement | null>(null)
const tpTplCv = ref<HTMLCanvasElement | null>(null)
const tpRespCv = ref<HTMLCanvasElement | null>(null)
const tpErrCv = ref<HTMLCanvasElement | null>(null)

const radius = ref(40)

const tpl = new Uint8ClampedArray(seq.tplSize * seq.tplSize)
for (let y = 0; y < seq.tplSize; y++) {
  for (let x = 0; x < seq.tplSize; x++) {
    tpl[y * seq.tplSize + x] = seq.grays[0][(seq.gt[0].y + y) * seq.w + seq.gt[0].x + x]
  }
}

const tpEst: { x: number; y: number }[] = []
const tpScore: number[] = []
const tpErr: number[] = []
const tpResp: Float32Array[] = []
let tpRespW = 0
let tpRespH = 0
const tpVersion = ref(0)

/** 预计算 30 帧 NCC 预测式搜索：以上一帧估计位置为中心开搜索窗 */
function runTemplatePrecompute() {
  tpEst.length = 0
  tpScore.length = 0
  tpErr.length = 0
  tpResp.length = 0
  let est = { x: seq.gt[0].x, y: seq.gt[0].y }
  tpEst.push(est)
  tpScore.push(1)
  tpErr.push(0)
  for (let t = 1; t < seq.frames; t++) {
    const m = trackTemplate(seq.grays[t], seq.w, seq.h, tpl, seq.tplSize, seq.tplSize, est.x, est.y, radius.value)
    est = { x: m.x, y: m.y }
    tpEst.push(est)
    tpScore.push(m.score)
    tpErr.push(Math.hypot(m.x - seq.gt[t].x, m.y - seq.gt[t].y))
    tpResp.push(m.response)
    tpRespW = m.rw
    tpRespH = m.rh
  }
  tpVersion.value++
}

const tpStats = computed(() => {
  void tpVersion.value
  const err = tpErr[frameIdx.value] ?? 0
  const score = tpScore[frameIdx.value] ?? 0
  return `第 ${frameIdx.value} 帧 · NCC 分数 ${score.toFixed(3)} · 位置误差 ${err.toFixed(1)}px（平均 ${(tpErr.reduce((a, b) => a + b, 0) / tpErr.length).toFixed(2)}px）`
})

function drawTemplate() {
  const t = frameIdx.value
  if (tpEst.length === 0) return
  // 模板画布（48×48 放大 3 倍）
  const tcv = tpTplCv.value
  if (tcv) {
    tcv.width = seq.tplSize * 3
    tcv.height = seq.tplSize * 3
    const tctx = ctxOf(tcv)
    const tmp = document.createElement('canvas')
    tmp.width = seq.tplSize
    tmp.height = seq.tplSize
    tmp.getContext('2d')!.putImageData(grayToImageData(tpl, seq.tplSize, seq.tplSize), 0, 0)
    tctx.imageSmoothingEnabled = false
    tctx.drawImage(tmp, 0, 0, tcv.width, tcv.height)
  }
  // 帧画布：搜索区 + 估计框 + GT 框
  const fcv = tpFrameCv.value
  if (fcv) {
    drawGrayFrame(fcv, seq.grays[t], seq.w, seq.h)
    const ctx = ctxOf(fcv)
    const e = tpEst[t]
    ctx.strokeStyle = '#f59e0b'
    ctx.lineWidth = 1.2
    ctx.setLineDash([4, 3])
    ctx.strokeRect(
      Math.max(0, e.x - radius.value) * SCALE,
      Math.max(0, e.y - radius.value) * SCALE,
      Math.min(seq.w, e.x + seq.tplSize + radius.value) * SCALE - Math.max(0, e.x - radius.value) * SCALE,
      Math.min(seq.h, e.y + seq.tplSize + radius.value) * SCALE - Math.max(0, e.y - radius.value) * SCALE,
    )
    ctx.setLineDash([])
    ctx.strokeStyle = '#16a34a'
    ctx.lineWidth = 2
    ctx.strokeRect(e.x * SCALE, e.y * SCALE, seq.tplSize * SCALE, seq.tplSize * SCALE)
    ctx.strokeStyle = '#f43f5e'
    ctx.lineWidth = 1.5
    ctx.setLineDash([5, 4])
    ctx.strokeRect(seq.gt[t].x * SCALE, seq.gt[t].y * SCALE, seq.tplSize * SCALE, seq.tplSize * SCALE)
    ctx.setLineDash([])
  }
  // 响应图（粗层 NCC，灰度表示，越亮越匹配）
  const rcv = tpRespCv.value
  if (rcv && tpResp.length > 0) {
    const resp = tpResp[Math.min(t, tpResp.length - 1)]
    const px = 4
    rcv.width = tpRespW * px
    rcv.height = tpRespH * px
    const rctx = ctxOf(rcv)
    const id = new ImageData(tpRespW, tpRespH)
    for (let i = 0; i < resp.length; i++) {
      const v = Math.max(0, Math.min(255, 128 + resp[i] * 127))
      id.data[i * 4] = v
      id.data[i * 4 + 1] = v
      id.data[i * 4 + 2] = v
      id.data[i * 4 + 3] = 255
    }
    const tmp = document.createElement('canvas')
    tmp.width = tpRespW
    tmp.height = tpRespH
    tmp.getContext('2d')!.putImageData(id, 0, 0)
    rctx.imageSmoothingEnabled = false
    rctx.drawImage(tmp, 0, 0, rcv.width, rcv.height)
  }
  // 误差曲线
  const ecv = tpErrCv.value
  if (ecv) {
    ecv.width = 480
    ecv.height = 170
    const ctx = ctxOf(ecv)
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, 480, 170)
    const L = 34
    const T = 14
    const W = 480 - L - 12
    const H = 170 - T - 20
    ctx.strokeStyle = '#e7e5e4'
    ctx.lineWidth = 1
    const maxErr = Math.max(8, ...tpErr)
    for (let gy = 0; gy <= 4; gy++) {
      const y = T + (gy * H) / 4
      ctx.beginPath()
      ctx.moveTo(L, y)
      ctx.lineTo(L + W, y)
      ctx.stroke()
      ctx.fillStyle = '#a8a29e'
      ctx.font = '10px sans-serif'
      ctx.textAlign = 'right'
      ctx.fillText((((maxErr * (4 - gy)) / 4) | 0).toString(), L - 5, y + 3)
    }
    ctx.textAlign = 'left'
    ctx.fillText('0', L - 5, T + H + 11)
    ctx.fillStyle = '#a8a29e'
    ctx.fillText('帧', L + W / 2, 168)
    ctx.strokeStyle = '#dc2626'
    ctx.lineWidth = 1.8
    ctx.beginPath()
    tpErr.forEach((e, i) => {
      const x = L + (i / Math.max(1, tpErr.length - 1)) * W
      const y = T + H - (e / maxErr) * H
      if (i === 0) ctx.moveTo(x, y)
      else ctx.lineTo(x, y)
    })
    ctx.stroke()
    // 当前帧标记
    const cx = L + (t / Math.max(1, tpErr.length - 1)) * W
    ctx.fillStyle = '#dc2626'
    ctx.beginPath()
    ctx.arc(cx, T + H - (tpErr[t] / maxErr) * H, 3.5, 0, Math.PI * 2)
    ctx.fill()
  }
}

// ==================== 初始化 ====================

async function onDemoMounted() {
  await nextTick()
  runOpticalPrecompute()
  runTemplatePrecompute()
  drawCurrent()
}

watch(radius, () => {
  runTemplatePrecompute()
  if (subTab.value === 'template') drawTemplate()
})

async function switchSubTab(t: SubTab) {
  playing.value = false
  if (timer !== null) window.clearInterval(timer)
  timer = null
  subTab.value = t
  await nextTick()
  drawCurrent()
}

watch(frameIdx, drawCurrent)

onBeforeUnmount(() => {
  if (timer !== null) window.clearInterval(timer)
})

// ==================== 代码块（数据与代码 Tab） ====================

const harrisCode = `// Harris 角点：窗口内梯度在多个方向都显著（两个特征值都大）
// 结构张量 M = Σ[Ix²  IxIy]
//               [IxIy Iy² ]
// 角点响应 R = det(M) − k·trace(M)² = λ1λ2 − k(λ1+λ2)²
const r = a * c - b * b - k * (a + c) * (a + c)
// R 超过阈值且在 7×7 窗口内是局部极大值 → 角点
// 合成序列的棋盘目标纹理角点密集，背景平滑几乎无角点`

const lkCode = `// Lucas-Kanade 光流：亮度恒定假设 prev(x) = next(x+u, y+v)
// 泰勒展开：Ix·u + Iy·v = prev − next = dt
// 每个角点取 (2·win+1)² 窗口做最小二乘（2×2 正规方程）：
// [ΣIx²  ΣIxIy] [u]   [ΣIx·dt]
// [ΣIxIy ΣIy² ] [v] = [ΣIy·dt]
const det = a11 * a22 - a12 * a12
if (Math.abs(det) < 1e-6) return 失败      // 窗口退化（平滑区）
const du = (a22 * b1 - a12 * b2) / det
const dv = (a11 * b2 - a12 * b1) / det
// 迭代 2 次：用当前估计 warp 下一帧重算 dt，收敛到亚像素精度
// 输入先做 3×3 均值模糊：梯度在多像素延展，线性化才成立`

const nccCode = `// NCC 模板匹配：零均值归一化互相关（对亮度平移/缩放不敏感）
// NCC = Σ(f−f̄)(g−ḡ) / sqrt(Σ(f−f̄)² · Σ(g−ḡ)²)
// 展开后窗口均值/方差经积分图 O(1) 查表，Σ(f·g) 直接相关：
//   num = Σ(f·g) − n·f̄·ḡ
// 由粗到精加速：
//   1) 图像与模板 2×2 下采样，粗层全搜索区求 NCC，记前 3 候选
//   2) 每个候选在原图 ±6px 邻域逐像素精搜，取全局最高分
// 搜索窗随跟踪移动（以上一帧估计为中心），可处理任意平移`

const gtPathCode = `// 合成运动序列：静态纹理背景 + 棋盘目标沿已知路径平移
// x(t) = 70 + 3t              （水平匀速）
// y(t) = 100 + 16·sin(0.2t)   （垂直正弦摆动）
// GT 轨迹 = 每帧目标框的真实位置，用于评估跟踪误差
// 目标为 8×8 棋盘纹理（角点密集），背景为低频值噪声（角点稀少）`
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
            :class="subTab === 'optical' ? 'bg-brand-600 text-white' : 'bg-stone-100 text-stone-600 hover:bg-stone-200'"
            @click="switchSubTab('optical')"
          >
            Lucas-Kanade 稀疏光流
          </button>
          <button
            type="button"
            class="cursor-pointer rounded-lg px-3 py-1.5 text-sm font-medium transition-colors"
            :class="subTab === 'template' ? 'bg-brand-600 text-white' : 'bg-stone-100 text-stone-600 hover:bg-stone-200'"
            @click="switchSubTab('template')"
          >
            NCC 模板匹配
          </button>
        </div>

        <!-- 播放控制 -->
        <div class="card flex flex-wrap items-center gap-4 p-4">
          <button
            type="button"
            class="cursor-pointer rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-brand-700"
            @click="togglePlay"
          >
            {{ playing ? '暂停' : '播放' }}
          </button>
          <button
            type="button"
            class="cursor-pointer rounded-lg bg-stone-100 px-3 py-1.5 text-sm text-stone-600 transition-colors hover:bg-stone-200"
            @click="stepFrame(-1)"
          >
            ◀ 上一帧
          </button>
          <button
            type="button"
            class="cursor-pointer rounded-lg bg-stone-100 px-3 py-1.5 text-sm text-stone-600 transition-colors hover:bg-stone-200"
            @click="stepFrame(1)"
          >
            下一帧 ▶
          </button>
          <input
            v-model.number="frameIdx"
            type="range"
            :min="0"
            :max="seq.frames - 1"
            :step="1"
            class="h-1.5 w-56 cursor-pointer appearance-none rounded-full bg-stone-200 accent-brand-600"
          />
          <span class="font-mono text-xs text-stone-500">{{ frameIdx + 1 }} / {{ seq.frames }} 帧</span>
          <span class="text-xs text-stone-400">合成序列 320×240：棋盘目标沿已知路径平移（虚线框 = GT 真值）</span>
        </div>

        <!-- ===== 光流 ===== -->
        <div v-if="subTab === 'optical'" class="space-y-4">
          <div class="card space-y-3 p-4">
            <h3 class="text-sm font-semibold text-ink">Lucas-Kanade 稀疏光流 + 中位流框跟踪</h3>
            <canvas ref="otFrameCv" class="mx-auto rounded ring-1 ring-stone-200" />
            <p class="rounded-lg bg-stone-50 p-2 text-center font-mono text-xs text-stone-700">{{ otStats }}</p>
            <p class="text-center text-xs text-stone-500">
              绿点 = Harris 角点（已逐帧接力跟踪）· 红箭头 = 光流位移 ×3 · 蓝框 = 中位流跟踪结果 · 玫红虚线框 = GT 真值
            </p>
          </div>
          <div class="card p-4">
            <h3 class="mb-2 text-sm font-semibold text-ink">原理：从角点位移到目标框</h3>
            <p class="text-sm leading-relaxed text-stone-600">
              第 1 帧在整幅图上做 Harris 角点检测——棋盘纹理角点密集、平滑背景几乎没有角点，因此绝大多数角点天然落在目标上；
              之后逐帧用 LK 求解每个角点的位移（红箭头）。<b>中位流</b>策略：取「当前跟踪框内」角点位移的中位数作为框的整体位移，
              个别角点的错误位移（如漂出目标的点）会被中位数鲁棒地滤掉。演示中蓝框始终紧贴玫红虚线框（GT），平均误差不到 2px。
              注意：LK 依赖「小位移 + 局部窗口」，这正是稀疏光流需要「逐帧接力」的原因——每帧位移 3px 远小于纹理周期，线性化才成立。
            </p>
          </div>
        </div>

        <!-- ===== 模板匹配 ===== -->
        <div v-else class="space-y-4">
          <div class="card space-y-3 p-4">
            <div class="flex flex-wrap items-center gap-4">
              <h3 class="text-sm font-semibold text-ink">NCC 模板匹配（由粗到精 + 积分图加速）</h3>
              <div class="w-48">
                <ParamSlider v-model="radius" label="搜索半径" :min="20" :max="60" :step="5" unit=" px" />
              </div>
            </div>
            <div class="grid gap-4 lg:grid-cols-3">
              <div>
                <h4 class="mb-1 text-center text-xs font-medium text-stone-500">模板（第 0 帧框取，48×48）</h4>
                <canvas ref="tpTplCv" class="mx-auto rounded ring-1 ring-stone-200" />
              </div>
              <div class="lg:col-span-2">
                <h4 class="mb-1 text-center text-xs font-medium text-stone-500">
                  跟踪帧：黄虚线 = 搜索区 · 绿框 = NCC 估计 · 玫红虚线 = GT
                </h4>
                <canvas ref="tpFrameCv" class="mx-auto rounded ring-1 ring-stone-200" />
              </div>
            </div>
            <p class="rounded-lg bg-stone-50 p-2 text-center font-mono text-xs text-stone-700">{{ tpStats }}</p>
            <div class="grid gap-4 lg:grid-cols-2">
              <div>
                <h4 class="mb-1 text-center text-xs font-medium text-stone-500">粗层 NCC 响应图（越亮越匹配）</h4>
                <canvas ref="tpRespCv" class="mx-auto rounded ring-1 ring-stone-200" />
              </div>
              <div>
                <h4 class="mb-1 text-center text-xs font-medium text-stone-500">位置误差（px，逐帧）</h4>
                <canvas ref="tpErrCv" class="mx-auto max-w-full rounded ring-1 ring-stone-200" />
              </div>
            </div>
            <p class="text-center text-xs text-stone-500">
              每帧以上一帧估计位置为中心开搜索窗（黄虚线），先在下采样图上全搜索，再在最优候选邻域精搜——30 帧全程平均误差 ≈ 0px。
              当目标不在搜索区时（如丢失），NCC 分数会骤降到 0.1 以下，可用于判断跟踪失败。
            </p>
          </div>
        </div>
      </div>
    </template>

    <!-- ============ 过程 ============ -->
    <template #process>
      <div class="space-y-5">
        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">传统路线 · Lucas-Kanade 稀疏光流</h2>
          <div class="flex flex-wrap items-center gap-1.5 text-xs">
            <template v-for="(s, i) in ['合成序列', 'Harris 角点检测', 'LK 窗口最小二乘求位移', '中位流更新跟踪框', '逐帧接力', '与 GT 对比误差']" :key="s">
              <span v-if="i > 0" class="text-stone-400">→</span>
              <span class="rounded-lg bg-teal-50 px-2.5 py-1.5 font-medium text-teal-700">{{ s }}</span>
            </template>
          </div>
          <p class="mt-3 text-sm leading-relaxed text-stone-600">
            光流是像素在相邻帧间的<b>位移矢量场</b>。稀疏光流只跟踪少量「好点」：先用 Harris 响应挑出角点
            （窗口内梯度在多个方向都显著，方程才可解），再对每个角点在局部窗口内用<b>亮度恒定约束</b>
            Ix·u + Iy·v = −It 做最小二乘拟合，解得 2×2 正规方程得到 (u, v)，迭代 2 次收敛到亚像素精度。
            目标框的移动由框内角点位移的<b>中位数</b>决定——这就是 MedianFlow 的思想，对个别错误位移鲁棒。
          </p>
        </div>
        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">传统路线 · NCC 模板匹配</h2>
          <div class="flex flex-wrap items-center gap-1.5 text-xs">
            <template v-for="(s, i) in ['首帧框取模板', '预测式搜索窗', '粗层全搜索 NCC', '前 3 候选精搜', '输出位置 + 响应图', '误差曲线评估']" :key="s">
              <span v-if="i > 0" class="text-stone-400">→</span>
              <span class="rounded-lg bg-teal-50 px-2.5 py-1.5 font-medium text-teal-700">{{ s }}</span>
            </template>
          </div>
          <p class="mt-3 text-sm leading-relaxed text-stone-600">
            模板匹配把跟踪转化为<b>图像检索</b>：在第一帧框出目标作为模板，之后每帧在搜索窗内滑动模板找最相似位置。
            <b>零均值归一化互相关（NCC）</b>对整体亮度平移与缩放不敏感，是标准相似度度量；
            窗口均值/方差由<b>积分图</b> O(1) 查询，配合<b>由粗到精</b>（下采样全搜索 + 原图精搜）加速。
            响应图峰值即目标位置，分数骤降意味着目标丢失。
          </p>
        </div>
      </div>
    </template>

    <!-- ============ 数据与代码 ============ -->
    <template #code>
      <div class="space-y-4">
        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">合成运动序列与 GT 轨迹（lib/tracking.ts）</h2>
          <pre class="overflow-x-auto rounded-lg bg-stone-900 p-4 text-xs leading-relaxed text-stone-100">{{ gtPathCode }}</pre>
        </div>
        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">Harris 角点（lib/tracking.ts）</h2>
          <pre class="overflow-x-auto rounded-lg bg-stone-900 p-4 text-xs leading-relaxed text-stone-100">{{ harrisCode }}</pre>
        </div>
        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">Lucas-Kanade 稀疏光流（lib/tracking.ts）</h2>
          <pre class="overflow-x-auto rounded-lg bg-stone-900 p-4 text-xs leading-relaxed text-stone-100">{{ lkCode }}</pre>
        </div>
        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">NCC 模板匹配（lib/tracking.ts）</h2>
          <pre class="overflow-x-auto rounded-lg bg-stone-900 p-4 text-xs leading-relaxed text-stone-100">{{ nccCode }}</pre>
        </div>
      </div>
    </template>
  </AlgorithmPage>
</template>
