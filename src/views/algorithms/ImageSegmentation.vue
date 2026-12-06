<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import AlgorithmPage from '@/components/AlgorithmPage.vue'
import ParamSlider from '@/components/ParamSlider.vue'
import { getAlgorithm } from '@/config/algorithms'
import {
  cloneImageData,
  computeHistogram,
  highlightMask,
  kmeansPixels,
  labelsToImage,
  loadImage,
  otsuThreshold,
  regionGrow,
  thresholdBinary,
  type KmeansSegResult,
} from '@/lib/image'

const meta = getAlgorithm('image-segmentation')!

const BASE = import.meta.env.BASE_URL + 'datasets/'

type SubTab = 'kmeans' | 'threshold' | 'grow'
const subTab = ref<SubTab>('kmeans')

/** 切换子算法：demo 区块用 v-if 渲染，切换后 canvas 是新建的，需要重新绘制 */
async function switchSubTab(t: SubTab) {
  subTab.value = t
  await nextTick()
  if (t === 'kmeans') {
    if (kmSrc && kmOrigCv.value) drawScaled(kmOrigCv.value, kmSrc, 560)
  } else if (t === 'threshold') {
    redrawThr()
  } else {
    drawRgBase()
  }
}

function ctxOf(cv: HTMLCanvasElement): CanvasRenderingContext2D {
  return cv.getContext('2d', { willReadFrequently: true })!
}

/** 把 ImageData 等比缩放到 maxW 宽绘制到 canvas（关闭平滑，保持像素清晰） */
function drawScaled(cv: HTMLCanvasElement, id: ImageData, maxW: number) {
  const scale = maxW / id.width
  const tmp = document.createElement('canvas')
  tmp.width = id.width
  tmp.height = id.height
  tmp.getContext('2d')!.putImageData(id, 0, 0)
  cv.width = Math.round(id.width * scale)
  cv.height = Math.round(id.height * scale)
  const ctx = ctxOf(cv)
  ctx.imageSmoothingEnabled = false
  ctx.drawImage(tmp, 0, 0, cv.width, cv.height)
}

/** 演示 Tab 首次渲染时（从「原理」切换过来）补画当前子页内容 */
async function onDemoMounted() {
  await nextTick()
  await switchSubTab(subTab.value)
  if (subTab.value === 'kmeans' && kmReady.value) {
    drawKmSeg()
    drawKmSse()
  }
}

// ==================== 路线一：K-Means 颜色聚类 ====================

const kmK = ref(5)
const kmBusy = ref(false)
const kmReady = ref(false)
const kmIters = ref(0)
const kmSse = ref<number[]>([])
const kmCounts = ref<number[]>([])
const kmCenters = ref<number[][]>([])
let kmResult: KmeansSegResult | null = null
let kmSrc: ImageData | null = null
let kmRunSeq = 0
const kmOrigCv = ref<HTMLCanvasElement | null>(null)
const kmSegCv = ref<HTMLCanvasElement | null>(null)
const kmSseCv = ref<HTMLCanvasElement | null>(null)

let kmDebounce: number | null = null

async function runKmeans() {
  if (!kmSrc) return
  const seq = ++kmRunSeq
  kmBusy.value = true
  await nextTick()
  await new Promise((r) => setTimeout(r, 30)) // 让「运行中」状态先渲染
  if (seq !== kmRunSeq || !kmSrc) {
    kmBusy.value = false
    return
  }
  const res = kmeansPixels(kmSrc, kmK.value, 15, 4)
  if (seq !== kmRunSeq) {
    kmBusy.value = false
    return
  }
  kmIters.value = res.iters
  kmSse.value = res.sse
  // 每类像素占比
  const counts = new Array(res.centers.length).fill(0)
  for (let i = 0; i < res.labels.length; i++) counts[res.labels[i]]++
  kmCounts.value = counts.map((c) => c / res.labels.length)
  kmCenters.value = res.centers.map((c) => [Math.round(c[0]), Math.round(c[1]), Math.round(c[2])])
  kmResult = res
  drawKmSeg()
  drawKmSse()
  kmReady.value = true
  kmBusy.value = false
}

function drawKmSeg() {
  if (!kmSrc || !kmSegCv.value || !kmResult) return
  const seg = labelsToImage(kmSrc, kmResult.labels, kmResult.centers)
  drawScaled(kmSegCv.value, seg, 560)
}

function drawKmSse() {
  const cv = kmSseCv.value
  if (!cv) return
  const sse = kmSse.value
  cv.width = 300
  cv.height = 170
  const ctx = ctxOf(cv)
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, 300, 170)
  ctx.strokeStyle = '#e7e5e4'
  ctx.lineWidth = 1
  for (let gy = 0; gy <= 4; gy++) {
    ctx.beginPath()
    ctx.moveTo(0, 10 + gy * 36)
    ctx.lineTo(300, 10 + gy * 36)
    ctx.stroke()
  }
  if (sse.length < 2) return
  const max = Math.max(...sse)
  const min = Math.min(...sse)
  ctx.strokeStyle = '#0ea5e9'
  ctx.lineWidth = 2
  ctx.beginPath()
  sse.forEach((v, i) => {
    const x = 10 + (i / (sse.length - 1)) * 280
    const y = 156 - ((v - min) / Math.max(max - min, 1e-9)) * 136
    if (i === 0) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
  })
  ctx.stroke()
  ctx.fillStyle = '#78716c'
  ctx.font = '11px sans-serif'
  ctx.fillText(`SSE 随迭代下降（${kmIters.value} 轮收敛）`, 10, 14)
  ctx.fillText(`${(min / 1e6).toFixed(1)}M`, 240, 150)
}

watch(kmK, () => {
  if (!kmSrc) return
  if (kmDebounce) window.clearTimeout(kmDebounce)
  kmDebounce = window.setTimeout(() => runKmeans(), 350)
})

// ==================== 路线二：阈值分割 ====================

const thrT = ref(128)
const thrOtsu = ref(128)
const thrHist = ref<number[]>([])
let thrSrc: ImageData | null = null
const thrGrayCv = ref<HTMLCanvasElement | null>(null)
const thrBinCv = ref<HTMLCanvasElement | null>(null)
const thrHistCv = ref<HTMLCanvasElement | null>(null)

function drawThrHist() {
  const cv = thrHistCv.value
  if (!cv || thrHist.value.length === 0) return
  const bins = thrHist.value
  const max = Math.max(1, ...bins)
  cv.width = 512
  cv.height = 200
  const ctx = ctxOf(cv)
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, 512, 200)
  const bw = 512 / 256
  for (let i = 0; i < 256; i++) {
    const bh = (bins[i] / max) * 168
    // 阈值左侧（前景）深色、右侧（背景）浅色
    ctx.fillStyle = i <= thrT.value ? '#334155' : '#cbd5e1'
    ctx.fillRect(i * bw, 192 - bh, bw + 0.5, bh)
  }
  // 当前阈值线
  const x = thrT.value * 2
  ctx.strokeStyle = '#ef4444'
  ctx.lineWidth = 2
  ctx.setLineDash([4, 3])
  ctx.beginPath()
  ctx.moveTo(x, 0)
  ctx.lineTo(x, 188)
  ctx.stroke()
  ctx.setLineDash([])
  ctx.fillStyle = '#ef4444'
  ctx.font = 'bold 11px sans-serif'
  ctx.fillText(`t=${thrT.value}`, Math.min(x + 4, 512 - 44), 14)
  ctx.fillStyle = '#16a34a'
  ctx.font = '11px sans-serif'
  ctx.fillText(`Otsu 自动 = ${thrOtsu.value}`, 8, 14)
}

function drawThrBin() {
  if (!thrSrc || !thrBinCv.value) return
  drawScaled(thrBinCv.value, thresholdBinary(thrSrc, thrT.value), 400)
}

function redrawThr() {
  if (!thrSrc) return
  if (thrGrayCv.value) drawScaled(thrGrayCv.value, thrSrc, 400)
  drawThrHist()
  drawThrBin()
}

function applyOtsu() {
  if (!thrSrc) return
  thrOtsu.value = otsuThreshold(thrSrc)
  thrT.value = thrOtsu.value
}

watch(thrT, () => {
  drawThrHist()
  drawThrBin()
})

// ==================== 路线三：区域生长 ====================

const rgTol = ref(40)
const rgSeed = ref<{ x: number; y: number } | null>(null)
const rgBusy = ref(false)
const rgDone = ref(false)
const rgCount = ref(0)
const rgPct = ref(0)
let rgSrc: ImageData | null = null
let rgTimer: number | null = null
const rgCv = ref<HTMLCanvasElement | null>(null)

function drawRgBase() {
  if (!rgSrc || !rgCv.value) return
  rgCv.value.width = rgSrc.width
  rgCv.value.height = rgSrc.height
  ctxOf(rgCv.value).putImageData(rgSrc, 0, 0)
  drawSeedMark()
}

function drawSeedMark() {
  const cv = rgCv.value
  if (!cv || !rgSeed.value) return
  const ctx = ctxOf(cv)
  const { x, y } = rgSeed.value
  ctx.strokeStyle = '#f43f5e'
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.moveTo(x - 9, y)
  ctx.lineTo(x + 9, y)
  ctx.moveTo(x, y - 9)
  ctx.lineTo(x, y + 9)
  ctx.stroke()
  ctx.strokeStyle = '#fff'
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.arc(x, y, 5, 0, Math.PI * 2)
  ctx.stroke()
}

function onRgClick(e: MouseEvent) {
  if (rgBusy.value || !rgSrc || !rgCv.value) return
  const rect = rgCv.value.getBoundingClientRect()
  const x = Math.max(0, Math.min(rgSrc.width - 1, Math.floor(((e.clientX - rect.left) / rect.width) * rgSrc.width)))
  const y = Math.max(0, Math.min(rgSrc.height - 1, Math.floor(((e.clientY - rect.top) / rect.height) * rgSrc.height)))
  rgSeed.value = { x, y }
  rgDone.value = false
  rgCount.value = 0
  rgPct.value = 0
  drawRgBase()
}

function startGrow() {
  if (!rgSrc || !rgSeed.value || !rgCv.value || rgBusy.value) return
  rgBusy.value = true
  rgDone.value = false
  const src = rgSrc
  const res = regionGrow(src, rgSeed.value.x, rgSeed.value.y, rgTol.value)
  const total = res.order.length
  rgCount.value = total
  rgPct.value = (total / (src.width * src.height)) * 100

  // 动画：把生长顺序分 ~45 帧逐步涂绿
  const grown = cloneImageData(src)
  const cv = rgCv.value
  const chunk = Math.max(64, Math.floor(total / 45))
  let pos = 0
  drawRgBase()
  rgTimer = window.setInterval(() => {
    const end = Math.min(pos + chunk, total)
    for (let i = pos; i < end; i++) {
      const p = res.order[i] * 4
      grown.data[p] = 34
      grown.data[p + 1] = 197
      grown.data[p + 2] = 94
    }
    pos = end
    ctxOf(cv).putImageData(grown, 0, 0)
    drawSeedMark()
    if (pos >= total) {
      window.clearInterval(rgTimer!)
      rgTimer = null
      rgBusy.value = false
      rgDone.value = true
      // 最终结果：区域内保留原色，区域外变暗
      ctxOf(cv).putImageData(highlightMask(src, res.mask, 0.25), 0, 0)
      drawSeedMark()
    }
  }, 33)
}

function resetGrow() {
  if (rgBusy.value) return
  rgSeed.value = null
  rgDone.value = false
  rgCount.value = 0
  rgPct.value = 0
  drawRgBase()
}

watch(rgTol, () => {
  // 容差变化后旧结果失效，回到原图待重新生长
  if (rgDone.value || rgCount.value > 0) {
    rgDone.value = false
    rgCount.value = 0
    rgPct.value = 0
    drawRgBase()
  }
})

// ==================== 加载数据 ====================

onMounted(async () => {
  try {
    const baby = await loadImage(BASE + 'kmeans_baby.png')
    const cv1 = document.createElement('canvas')
    cv1.width = baby.naturalWidth
    cv1.height = baby.naturalHeight
    ctxOf(cv1).drawImage(baby, 0, 0)
    kmSrc = ctxOf(cv1).getImageData(0, 0, cv1.width, cv1.height)
    if (kmOrigCv.value) drawScaled(kmOrigCv.value, kmSrc, 560)
    await runKmeans()
  } catch {
    kmReady.value = false
  }
  try {
    const shapes = await loadImage(BASE + 'gen_shapes.png')
    const cv2 = document.createElement('canvas')
    cv2.width = shapes.naturalWidth
    cv2.height = shapes.naturalHeight
    ctxOf(cv2).drawImage(shapes, 0, 0)
    const shapesId = ctxOf(cv2).getImageData(0, 0, cv2.width, cv2.height)
    thrSrc = shapesId
    rgSrc = cloneImageData(shapesId)
    thrHist.value = computeHistogram(thrSrc, 'gray')
    applyOtsu()
    redrawThr()
    drawRgBase()
  } catch {
    // 忽略：阈值/区域生长子页会显示加载失败
  }
})

onBeforeUnmount(() => {
  if (rgTimer) window.clearInterval(rgTimer)
  if (kmDebounce) window.clearTimeout(kmDebounce)
})

// ==================== 代码片段 ====================

const kmeansCode = `// K-Means 颜色聚类分割（核心迭代）
// kmeans++ 初始化 → 迭代「分配 → 更新中心」→ 全图分配标签
const centers: number[][] = []
// 1) kmeans++：按「到最近中心距离平方」加权抽取初始中心
// 2) 迭代直到中心几乎不动（moved < 0.1）或达到 maxIter
for (let it = 0; it < maxIter; it++) {
  counts.fill(0); sums.fill(0)
  let sse = 0
  for (const s of samples) {
    let best = 0, bestD = Infinity
    for (let c = 0; c < k; c++) {
      const d = (s.r - centers[c][0]) ** 2
              + (s.g - centers[c][1]) ** 2
              + (s.b - centers[c][2]) ** 2
      if (d < bestD) { bestD = d; best = c }
    }
    assign[s] = best; sse += bestD
    counts[best]++; sums[best] += s.rgb
  }
  // 簇中心 = 簇内像素颜色均值
  for (let c = 0; c < k; c++)
    centers[c] = sums[c] / counts[c]
}
// 3) 全图像素分配到最近中心 → labels（分割结果）`

const otsuCode = `// Otsu 最大类间方差：遍历 t 求最佳阈值
function otsuThreshold(hist: number[]): number {
  const total = sum(hist)
  let sumAll = 0
  for (let i = 0; i < 256; i++) sumAll += i * hist[i]
  let w0 = 0, sum0 = 0, bestT = 0, bestVar = -1
  for (let t = 0; t < 256; t++) {
    w0 += hist[t]                    // 前景像素占比
    if (w0 === 0) continue
    const w1 = total - w0            // 背景像素占比
    if (w1 === 0) break
    sum0 += t * hist[t]
    const mu0 = sum0 / w0            // 前景均值
    const mu1 = (sumAll - sum0) / w1 // 背景均值
    const v = w0 * w1 * (mu0 - mu1) ** 2  // 类间方差
    if (v > bestVar) { bestVar = v; bestT = t }
  }
  return bestT
}
// 二值化：gray > t ? 255 : 0`

const growCode = `// 区域生长：种子点 + 8 邻域 BFS 扩张
function regionGrow(src, seedX, seedY, tolerance) {
  const mask = new Uint8Array(w * h)
  const queue = new Int32Array(w * h)
  let head = 0, tail = 0
  const seedColor = pixelAt(src, seedX, seedY) // [r,g,b]
  const tol2 = tolerance * tolerance
  const seed = seedY * w + seedX
  mask[seed] = 1
  queue[tail++] = seed
  while (head < tail) {
    const cur = queue[head++]
    for (const nb of neighbors8(cur)) {   // 8 邻域
      if (mask[nb]) continue
      const c = pixelAt(src, nb)
      const d = (c[0]-seedColor[0]) ** 2
              + (c[1]-seedColor[1]) ** 2
              + (c[2]-seedColor[2]) ** 2
      if (d <= tol2) {        // 相似性准则：颜色距离 ≤ 容差
        mask[nb] = 1
        queue[tail++] = nb    // 加入区域，继续扩张
      }
    }
  }
  return mask
}`
</script>

<template>
  <AlgorithmPage :meta="meta">
    <!-- ============ 演示 ============ -->
    <template #demo>
      <div class="space-y-4" @vue:mounted="onDemoMounted">
        <!-- 子算法切换 -->
        <div class="card flex flex-wrap items-center gap-2 p-3">
          <span class="mr-1 text-xs font-medium text-stone-500">选择分割方法：</span>
          <button
            type="button"
            class="cursor-pointer rounded-lg px-3 py-1.5 text-sm font-medium transition-colors"
            :class="subTab === 'kmeans' ? 'bg-brand-600 text-white' : 'bg-stone-100 text-stone-600 hover:bg-stone-200'"
            @click="switchSubTab('kmeans')"
          >
            K-Means 颜色聚类
          </button>
          <button
            type="button"
            class="cursor-pointer rounded-lg px-3 py-1.5 text-sm font-medium transition-colors"
            :class="subTab === 'threshold' ? 'bg-brand-600 text-white' : 'bg-stone-100 text-stone-600 hover:bg-stone-200'"
            @click="switchSubTab('threshold')"
          >
            阈值分割（Otsu）
          </button>
          <button
            type="button"
            class="cursor-pointer rounded-lg px-3 py-1.5 text-sm font-medium transition-colors"
            :class="subTab === 'grow' ? 'bg-brand-600 text-white' : 'bg-stone-100 text-stone-600 hover:bg-stone-200'"
            @click="switchSubTab('grow')"
          >
            区域生长
          </button>
        </div>

        <!-- ===== K-Means ===== -->
        <div v-if="subTab === 'kmeans'" class="space-y-4">
          <div class="card space-y-3 p-4">
            <div class="flex flex-wrap items-end gap-6">
              <div class="w-44">
                <ParamSlider v-model="kmK" label="聚类数 K" :min="2" :max="8" :step="1" />
              </div>
              <button
                type="button"
                class="cursor-pointer rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50"
                :disabled="kmBusy || !kmSrc"
                @click="runKmeans"
              >
                {{ kmBusy ? '聚类中…' : '重新运行' }}
              </button>
              <p class="text-xs text-stone-500">
                拖动 K 自动重新聚类：把像素当作三维空间（R,G,B）中的点，聚成 K 个颜色簇，每个簇就是一种「分割区域」
              </p>
            </div>
            <div class="grid gap-4 md:grid-cols-2">
              <div>
                <h3 class="mb-2 text-sm font-semibold text-ink">原图</h3>
                <canvas ref="kmOrigCv" class="mx-auto rounded ring-1 ring-stone-200" />
              </div>
              <div>
                <h3 class="mb-2 text-sm font-semibold text-ink">分割结果（每像素 = 簇中心颜色）</h3>
                <canvas ref="kmSegCv" class="mx-auto rounded ring-1 ring-stone-200" />
              </div>
            </div>
            <!-- 簇颜色图例 -->
            <div v-if="kmReady" class="flex flex-wrap items-center gap-3">
              <span class="text-xs font-medium text-stone-500">K={{ kmK }} 个簇：</span>
              <span v-for="(c, i) in kmCenters" :key="i" class="flex items-center gap-1.5 text-xs text-stone-600">
                <span
                  class="inline-block h-3.5 w-3.5 rounded ring-1 ring-stone-300"
                  :style="{ backgroundColor: `rgb(${c[0]},${c[1]},${c[2]})` }"
                />
                {{ (kmCounts[i] * 100).toFixed(1) }}%
              </span>
            </div>
          </div>
          <div class="card p-4">
            <h3 class="mb-2 text-sm font-semibold text-ink">收敛过程（SSE：所有样本到簇中心的距离平方和）</h3>
            <canvas ref="kmSseCv" class="mx-auto rounded ring-1 ring-stone-200" width="300" height="170" />
            <p class="mt-2 text-center text-xs text-stone-500">
              每轮迭代「分配 → 更新中心」，SSE 单调下降；中心几乎不再移动时收敛（演示使用 kmeans++ 初始化避免陷入差的局部解）
            </p>
          </div>
        </div>

        <!-- ===== 阈值分割 ===== -->
        <div v-else-if="subTab === 'threshold'" class="space-y-4">
          <div class="card space-y-3 p-4">
            <div class="flex flex-wrap items-end gap-6">
              <div class="w-52">
                <ParamSlider v-model="thrT" label="分割阈值 t（拖动实时更新）" :min="0" :max="255" :step="1" />
              </div>
              <button
                type="button"
                class="cursor-pointer rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
                :disabled="!thrSrc"
                @click="applyOtsu"
              >
                Otsu 自动求阈值
              </button>
              <p class="text-xs text-stone-500">灰度直方图呈双峰（深色形状 vs 浅色背景），Otsu 在双峰之间自动找分割点</p>
            </div>
            <div class="grid gap-4 md:grid-cols-2">
              <div>
                <h3 class="mb-2 text-sm font-semibold text-ink">灰度图</h3>
                <canvas ref="thrGrayCv" class="mx-auto rounded ring-1 ring-stone-200" />
              </div>
              <div>
                <h3 class="mb-2 text-sm font-semibold text-ink">二值化结果（黑=前景，白=背景）</h3>
                <canvas ref="thrBinCv" class="mx-auto rounded ring-1 ring-stone-200" />
              </div>
            </div>
          </div>
          <div class="card p-4">
            <h3 class="mb-2 text-sm font-semibold text-ink">灰度直方图（红线 = 当前阈值）</h3>
            <canvas ref="thrHistCv" class="mx-auto w-full max-w-xl rounded ring-1 ring-stone-200" />
            <p class="mt-2 text-center text-xs text-stone-500">
              左峰 = 前景（形状，低灰度），右峰 = 背景（高灰度）；把 t 拖到两峰之间即可干净地分开前景与背景
            </p>
          </div>
        </div>

        <!-- ===== 区域生长 ===== -->
        <div v-else class="space-y-4">
          <div class="card space-y-3 p-4">
            <div class="flex flex-wrap items-end gap-6">
              <div class="w-52">
                <ParamSlider v-model="rgTol" label="相似性容差（RGB 距离）" :min="5" :max="120" :step="1" />
              </div>
              <button
                type="button"
                class="cursor-pointer rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50"
                :disabled="rgBusy || !rgSeed"
                @click="startGrow"
              >
                {{ rgBusy ? '生长中…' : '开始生长' }}
              </button>
              <button
                type="button"
                class="cursor-pointer rounded-lg bg-stone-100 px-4 py-2 text-sm font-medium text-stone-600 transition-colors hover:bg-stone-200 disabled:cursor-not-allowed disabled:opacity-50"
                :disabled="rgBusy"
                @click="resetGrow"
              >
                重置
              </button>
              <p v-if="rgCount > 0" class="text-xs text-stone-600">
                生长区域：<b class="text-emerald-600">{{ rgCount.toLocaleString() }}</b> 像素（占全图 {{ rgPct.toFixed(1) }}%）
                <span v-if="rgDone" class="ml-1 text-emerald-600">✓ 完成</span>
              </p>
            </div>
            <div class="text-center">
              <canvas
                ref="rgCv"
                class="mx-auto max-w-md cursor-crosshair rounded ring-1 ring-stone-200"
                @click="onRgClick"
              />
              <p class="mt-2 text-xs text-stone-500">
                ① 在图上点击选择种子点（红色十字）→ ② 点「开始生长」：从种子出发，把颜色相近的 8 邻域像素逐步并入区域（绿色扩散动画）
              </p>
              <p class="text-xs text-stone-500">
                提示：容差小时只长出一个形状；把容差调大（如 90+）可跨越形状间差异，观察「区域泄漏」——这正是区域生长的局限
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
          <h2 class="mb-3 text-base font-semibold text-ink">方法一 · K-Means 颜色聚类分割（课件 ch3.2）</h2>
          <p class="mb-2 text-sm leading-relaxed text-stone-600">
            把图像看成一堆三维点（R,G,B），用 K-Means 聚成 K 类：目标函数为<b>误差平方和 SSE = Σ‖x − c(x)‖²</b>，
            迭代执行两步——<b>分配</b>（每个点归到最近簇中心）与<b>更新</b>（簇中心取簇内均值），SSE 单调下降直至收敛。
            每类的中心颜色代替该类所有像素，即得到按颜色划分的分割图。
          </p>
          <ul class="list-disc space-y-1 pl-5 text-sm text-stone-600">
            <li>初始中心用 <b>kmeans++</b> 选取（按距离平方加权抽样），避免随机初始化收敛到差的局部解</li>
            <li>K 越大分割越细：K=2 大致分离前景/背景，K=5~8 分出皮肤/头发/衣服等颜色区域</li>
            <li>局限：只考虑颜色、不考虑空间位置与语义，同类颜色不同目标会被合并</li>
          </ul>
        </div>

        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">方法二 · 阈值分割与 Otsu 法</h2>
          <p class="mb-2 text-sm leading-relaxed text-stone-600">
            最古老也最常用的分割方法：找一个灰度阈值 t，把像素分成前景与背景两类。关键问题是如何自动选 t——
            <b>Otsu 最大类间方差法</b>遍历所有 t，最大化类间方差：
          </p>
          <p class="my-3 rounded-lg bg-stone-50 p-3 text-center font-mono text-sm text-stone-700">
            σ²(t) = w₀·w₁·(μ₀ − μ₁)² &nbsp;&nbsp;（w₀/w₁：两类像素占比，μ₀/μ₁：两类灰度均值）
          </p>
          <ul class="list-disc space-y-1 pl-5 text-sm text-stone-600">
            <li>直方图呈<b>双峰</b>（前景峰 + 背景峰）时，Otsu 阈值落在两峰之间的谷底，分割最干净</li>
            <li>手动拖动阈值线可直观理解：t 过低会把背景误判为前景，过高则漏掉目标</li>
            <li>局限：对光照不均、噪声敏感；只适合灰度双峰场景（更鲁棒的做法是自适应阈值）</li>
          </ul>
        </div>

        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">方法三 · 区域生长</h2>
          <p class="mb-2 text-sm leading-relaxed text-stone-600">
            交互式分割：用户给出一个<b>种子点</b>，算法以种子颜色为基准，用<b>相似性准则</b>（颜色距离 ≤ 容差）判断邻居是否属于同一区域，
            以 8 邻域 <b>BFS 队列</b>逐步向外扩张，直到没有像素满足准则为止。本质上是「从内向外填充」的连通域搜索。
          </p>
          <ul class="list-disc space-y-1 pl-5 text-sm text-stone-600">
            <li>生长顺序 = BFS 出队顺序，演示中的绿色扩散动画就是真实的队列扩张过程</li>
            <li>容差决定边界：容差小 → 只长出一个形状；容差大 → 跨越边界产生<b>区域泄漏</b></li>
            <li>应用：医学影像病灶勾画、交互式抠图、遥感地物提取；对噪声敏感，常用区域分裂合并等改进</li>
          </ul>
        </div>
      </div>
    </template>

    <!-- ============ 数据与代码 ============ -->
    <template #code>
      <div class="space-y-4">
        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">K-Means 颜色聚类核心代码</h2>
          <pre class="overflow-x-auto rounded-lg bg-stone-900 p-4 text-xs leading-relaxed text-stone-100">{{ kmeansCode }}</pre>
        </div>
        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">Otsu 阈值分割核心代码</h2>
          <pre class="overflow-x-auto rounded-lg bg-stone-900 p-4 text-xs leading-relaxed text-stone-100">{{ otsuCode }}</pre>
        </div>
        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">区域生长核心代码</h2>
          <pre class="overflow-x-auto rounded-lg bg-stone-900 p-4 text-xs leading-relaxed text-stone-100">{{ growCode }}</pre>
        </div>
      </div>
    </template>
  </AlgorithmPage>
</template>
