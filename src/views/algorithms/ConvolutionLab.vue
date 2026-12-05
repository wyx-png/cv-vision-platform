<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch } from 'vue'
import AlgorithmPage from '@/components/AlgorithmPage.vue'
import DataSetPicker, { type DataSetItem } from '@/components/DataSetPicker.vue'
import ImageUploader from '@/components/ImageUploader.vue'
import KernelMatrix from '@/components/KernelMatrix.vue'
import { getAlgorithm } from '@/config/algorithms'
import { loadImage, imageToImageData, convolveRaw, putImageDataToCanvas, type RawConvolveResult } from '@/lib/image'

const meta = getAlgorithm('convolution-lab')!

const BASE = import.meta.env.BASE_URL + 'datasets/'

const datasetItems: DataSetItem[] = [
  { id: 'airport', name: '候机大厅（实拍）', url: BASE + 'scene_airport.png', note: '边缘纹理丰富', builtin: true },
  { id: 'rainbow', name: '彩虹色带', url: BASE + 'gen_rainbow.png', note: '平滑区域', builtin: true },
  { id: 'hsv', name: 'HSV 渐变', url: BASE + 'gen_hsv_gradient.png', note: '渐变平滑', builtin: true },
  { id: 'rgb', name: 'RGB 渐变', url: BASE + 'gen_rgb_gradient.png', note: '三通道渐变', builtin: true },
]

const selected = ref('airport')
const loading = ref(false)
const errorMsg = ref('')
const srcData = ref<ImageData | null>(null)

// ---------- 核参数 ----------
type DisplayMode = 'clip' | 'abs' | 'offset'
const displayModeOptions: { id: DisplayMode; label: string; note: string }[] = [
  { id: 'clip', label: '截断显示', note: '负值→0，>255→255' },
  { id: 'abs', label: '取绝对值', note: 'Sobel 等常用' },
  { id: 'offset', label: '+128 偏移', note: '负值可见，正负分色' },
]

const identity3 = [0, 0, 0, 0, 1, 0, 0, 0, 0]
const identity5 = new Array<number>(25).fill(0)
identity5[12] = 1

const kSize = ref<3 | 5>(3)
const kernel = ref<number[]>(identity3.slice())
const normalize = ref(false)
const displayMode = ref<DisplayMode>('clip')
const sizeOptions: (3 | 5)[] = [3, 5]

interface Preset {
  id: string
  name: string
  size: 3 | 5
  kernel: number[]
  mode: DisplayMode
  normalize: boolean
  desc: string
}

const g5 = [1, 4, 6, 4, 1]

const presets: Preset[] = [
  { id: 'identity3', name: '恒等', size: 3, kernel: identity3, mode: 'clip', normalize: false, desc: '输出等于输入，可用来验证卷积正确性' },
  { id: 'box3', name: '均值模糊', size: 3, kernel: new Array<number>(9).fill(1 / 9), mode: 'clip', normalize: false, desc: '邻域平均，核和为 1 → 平滑' },
  { id: 'gauss3', name: '高斯模糊', size: 3, kernel: [1, 2, 1, 2, 4, 2, 1, 2, 1].map((v) => v / 16), mode: 'clip', normalize: false, desc: '距离加权平均，平滑更自然' },
  { id: 'sharpen3', name: '锐化', size: 3, kernel: [0, -1, 0, -1, 5, -1, 0, -1, 0], mode: 'clip', normalize: false, desc: '放大中心与邻域的差异，细节更突出' },
  { id: 'sobelX3', name: 'Sobel X', size: 3, kernel: [-1, 0, 1, -2, 0, 2, -1, 0, 1], mode: 'abs', normalize: false, desc: '提取水平方向梯度（垂直边缘），建议取绝对值' },
  { id: 'sobelY3', name: 'Sobel Y', size: 3, kernel: [-1, -2, -1, 0, 0, 0, 1, 2, 1], mode: 'abs', normalize: false, desc: '提取垂直方向梯度（水平边缘）' },
  { id: 'laplace3', name: '拉普拉斯', size: 3, kernel: [0, -1, 0, -1, 4, -1, 0, -1, 0], mode: 'abs', normalize: false, desc: '二阶差分，核和为 0 → 提取边缘' },
  { id: 'emboss3', name: '浮雕', size: 3, kernel: [-2, -1, 0, -1, 1, 1, 0, 1, 2], mode: 'offset', normalize: false, desc: '沿对角线差分，建议 +128 偏移显示' },
  { id: 'outline3', name: '轮廓提取', size: 3, kernel: [-1, -1, -1, -1, 8, -1, -1, -1, -1], mode: 'clip', normalize: false, desc: '8 邻域差分，提取物体轮廓' },
  { id: 'box5', name: '均值模糊 5×5', size: 5, kernel: new Array<number>(25).fill(1 / 25), mode: 'clip', normalize: false, desc: '更大邻域平均，模糊更强' },
  { id: 'gauss5', name: '高斯模糊 5×5', size: 5, kernel: g5.flatMap((a) => g5.map((b) => (a * b) / 256)), mode: 'clip', normalize: false, desc: '5×5 高斯核（σ≈1），平滑更明显' },
]

function loadPreset(p: Preset) {
  kSize.value = p.size
  kernel.value = p.kernel.slice()
  displayMode.value = p.mode
  normalize.value = p.normalize
}

function setSize(s: 3 | 5) {
  kSize.value = s
  kernel.value = (s === 3 ? identity3 : identity5).slice()
}

function clearKernel() {
  kernel.value = kernel.value.map(() => 0)
}

// ---------- 数据加载 ----------
async function loadFromUrl(url: string) {
  loading.value = true
  errorMsg.value = ''
  try {
    const img = await loadImage(url)
    const d = imageToImageData(img, 480)
    srcData.value = d
    anchor.value = { x: Math.floor(d.width / 2), y: Math.floor(d.height / 2) }
  } catch (e) {
    errorMsg.value = e instanceof Error ? e.message : '图片加载失败'
  } finally {
    loading.value = false
  }
}

function onSelect(item: DataSetItem) {
  if (item.url) loadFromUrl(item.url)
}

function onUpload(url: string) {
  loadFromUrl(url)
}

// ---------- 卷积计算（防抖） ----------
const busy = ref(false)
const resultData = ref<ImageData | null>(null)

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v
}

function rawToImageData(raw: RawConvolveResult, mode: DisplayMode, w: number, h: number): ImageData {
  const out = new ImageData(w, h)
  const o = out.data
  for (let p = 0, i = 0; p < w * h; p++, i += 4) {
    let vr = raw.r[p]
    let vg = raw.g[p]
    let vb = raw.b[p]
    if (mode === 'abs') {
      vr = Math.abs(vr)
      vg = Math.abs(vg)
      vb = Math.abs(vb)
    } else if (mode === 'offset') {
      vr += 128
      vg += 128
      vb += 128
    }
    o[i] = clampByte(vr)
    o[i + 1] = clampByte(vg)
    o[i + 2] = clampByte(vb)
    o[i + 3] = 255
  }
  return out
}

let timer: number | undefined

function schedule() {
  window.clearTimeout(timer)
  busy.value = true
  timer = window.setTimeout(() => {
    const src = srcData.value
    if (src) {
      let k = kernel.value.slice()
      const sumK = k.reduce((s, v) => s + v, 0)
      if (normalize.value && Math.abs(sumK) > 1e-6) k = k.map((v) => v / sumK)
      resultData.value = rawToImageData(
        convolveRaw(src, k, kSize.value),
        displayMode.value,
        src.width,
        src.height,
      )
    }
    busy.value = false
  }, 120)
}

watch(kernel, schedule, { deep: true })
watch([srcData, kSize, normalize, displayMode], schedule)

const sumK = computed(() => kernel.value.reduce((s, v) => s + v, 0))

// ---------- 滑动窗口：锚点 + 动画 ----------
const anchor = ref<{ x: number; y: number } | null>(null)
const playing = ref(false)
const resultCanvas = ref<HTMLCanvasElement | null>(null)
const overlayCanvas = ref<HTMLCanvasElement | null>(null)

// 结果绘制到画布（画布挂载时也会触发补绘）
watch([resultData, resultCanvas], async () => {
  await nextTick()
  if (resultData.value && resultCanvas.value) {
    putImageDataToCanvas(resultCanvas.value, resultData.value)
  }
})

function onCanvasClick(e: MouseEvent) {
  const canvas = resultCanvas.value
  const d = resultData.value
  if (!canvas || !d) return
  const rect = canvas.getBoundingClientRect()
  const x = Math.floor(((e.clientX - rect.left) / rect.width) * d.width)
  const y = Math.floor(((e.clientY - rect.top) / rect.height) * d.height)
  anchor.value = {
    x: Math.min(Math.max(x, 0), d.width - 1),
    y: Math.min(Math.max(y, 0), d.height - 1),
  }
  playing.value = false
}

const STEP_MS = 120
const STEP_PX = 12
let rafId = 0
let lastTick = 0

function tick(t: number) {
  if (!playing.value) return
  if (t - lastTick >= STEP_MS) {
    lastTick = t
    const d = srcData.value
    const a = anchor.value
    if (d && a) {
      a.x += STEP_PX
      if (a.x >= d.width) {
        a.x = 0
        a.y += STEP_PX
        if (a.y >= d.height) a.y = 0
      }
    }
  }
  rafId = requestAnimationFrame(tick)
}

function togglePlay() {
  playing.value = !playing.value
  if (playing.value) {
    if (!anchor.value) anchor.value = { x: 0, y: 0 }
    lastTick = performance.now()
    rafId = requestAnimationFrame(tick)
  } else {
    cancelAnimationFrame(rafId)
  }
}

onUnmounted(() => cancelAnimationFrame(rafId))

// 覆盖层：遮罩 + 高亮核窗口（画布挂载时也会触发补绘）
watch([anchor, kSize, srcData, overlayCanvas], async () => {
  await nextTick()
  const cv = overlayCanvas.value
  const d = srcData.value
  if (!cv || !d) return
  cv.width = d.width
  cv.height = d.height
  const ctx = cv.getContext('2d')!
  ctx.clearRect(0, 0, cv.width, cv.height)
  if (!anchor.value) return
  const k = kSize.value
  const half = Math.floor(k / 2)
  const x0 = Math.min(Math.max(anchor.value.x - half, 0), d.width - k)
  const y0 = Math.min(Math.max(anchor.value.y - half, 0), d.height - k)
  ctx.fillStyle = 'rgba(15, 23, 42, 0.4)'
  ctx.fillRect(0, 0, cv.width, cv.height)
  ctx.clearRect(x0, y0, k, k)
  ctx.strokeStyle = '#f59e0b'
  ctx.lineWidth = 2
  ctx.strokeRect(x0 + 1, y0 + 1, k - 2, k - 2)
})

// ---------- 窗口计算明细（以 R 通道为例） ----------
interface Detail {
  x: number
  y: number
  win: number[]
  kk: string[]
  prod: string[]
  sum: string
  output: number
  normalized: boolean
}

const detail = computed<Detail | null>(() => {
  const d = srcData.value
  const a = anchor.value
  if (!d || !a) return null
  const k = kSize.value
  const half = Math.floor(k / 2)
  const x0 = Math.min(Math.max(a.x - half, 0), d.width - k)
  const y0 = Math.min(Math.max(a.y - half, 0), d.height - k)
  const sumK0 = kernel.value.reduce((s, v) => s + v, 0)
  const normalized = normalize.value && Math.abs(sumK0) > 1e-6
  const win: number[] = []
  const kk: string[] = []
  const prod: string[] = []
  let sum = 0
  for (let ky = 0; ky < k; ky++) {
    for (let kx = 0; kx < k; kx++) {
      const idx = ((y0 + ky) * d.width + (x0 + kx)) * 4
      const v = d.data[idx]
      const wgt = normalized
        ? kernel.value[ky * k + kx] / sumK0
        : kernel.value[ky * k + kx]
      win.push(v)
      kk.push(wgt.toFixed(2))
      prod.push((v * wgt).toFixed(1))
      sum += v * wgt
    }
  }
  let output = sum
  if (displayMode.value === 'abs') output = Math.abs(output)
  else if (displayMode.value === 'offset') output += 128
  output = Math.round(Math.min(255, Math.max(0, output)))
  return { x: a.x, y: a.y, win, kk, prod, sum: sum.toFixed(1), output, normalized }
})

// ---------- 数据与代码 Tab ----------
const codeSnippets = [
  {
    title: '通用卷积核心',
    code: `// 核心：通用二维卷积（R/G/B 三通道分别计算）
for (let y = 0; y < h; y++)
  for (let x = 0; x < w; x++) {
    let sr = 0, sg = 0, sb = 0
    for (let ky = 0; ky < kSize; ky++)
      for (let kx = 0; kx < kSize; kx++) {
        const wgt = kernel[ky * kSize + kx]      // 核权重
        const p = pixel(x + kx - half, y + ky - half) // 边界复制
        sr += wgt * p.r
        sg += wgt * p.g
        sb += wgt * p.b
      }
    out(x, y) = display(sr, sg, sb)   // 按显示模式转换
  }`,
  },
  {
    title: '预设核定义',
    code: `// 预设核示例（3×3，行优先）
恒等     [ 0  0  0 / 0  1  0 / 0  0  0]     输出=输入
均值模糊 [ 1  1  1 / 1  1  1 / 1  1  1] /9  核和为 1 → 平滑
高斯模糊 [ 1  2  1 / 2  4  2 / 1  2  1] /16 距离加权平滑
锐化     [ 0 -1  0 / -1  5 -1 / 0 -1  0]    放大中心与邻域差异
Sobel X  [-1  0  1 / -2  0  2 / -1  0  1]    水平梯度（垂直边缘）
浮雕     [-2 -1  0 / -1  1  1 /  0  1  2]    对角线差分 → 立体感`,
  },
]

// 初始加载默认数据集
loadFromUrl(datasetItems[0].url!)
</script>

<template>
  <AlgorithmPage :meta="meta">
    <!-- ================= 演示 Tab ================= -->
    <template #demo>
      <div class="grid gap-5 xl:grid-cols-[320px_1fr]">
        <!-- 左侧控制面板 -->
        <div class="space-y-5">
          <div class="card p-4">
            <DataSetPicker
              :items="datasetItems"
              :model-value="selected"
              @update:model-value="selected = $event"
              @select="onSelect"
            />
          </div>
          <div class="card p-4">
            <h3 class="mb-2 text-xs font-semibold uppercase tracking-wider text-stone-400">
              本地上传
            </h3>
            <ImageUploader @uploaded="onUpload" />
          </div>

          <div class="card space-y-3 p-4">
            <h3 class="text-xs font-semibold uppercase tracking-wider text-stone-400">
              预设核（一键载入）
            </h3>
            <div class="grid grid-cols-2 gap-1.5">
              <button
                v-for="p in presets"
                :key="p.id"
                type="button"
                class="cursor-pointer rounded-lg border border-stone-200 bg-white px-1 py-1.5 text-xs font-medium text-stone-600 transition-colors hover:border-brand-300"
                :title="p.desc"
                @click="loadPreset(p)"
              >
                {{ p.name }}
              </button>
            </div>
          </div>

          <div class="card space-y-3 p-4">
            <h3 class="text-xs font-semibold uppercase tracking-wider text-stone-400">
              核大小与显示
            </h3>
            <div class="grid grid-cols-2 gap-1.5">
              <button
                v-for="s in sizeOptions"
                :key="s"
                type="button"
                class="cursor-pointer rounded-lg border px-1 py-1.5 text-xs font-medium transition-colors"
                :class="
                  kSize === s
                    ? 'border-brand-600 bg-brand-600 text-white'
                    : 'border-stone-200 bg-white text-stone-600 hover:border-brand-300'
                "
                @click="setSize(s)"
              >
                {{ s }}×{{ s }}
              </button>
            </div>
            <label class="flex cursor-pointer items-center gap-2 text-xs text-stone-600">
              <input v-model="normalize" type="checkbox" class="accent-brand-600" />
              归一化（除以权重和）
            </label>
            <p class="text-[11px] text-stone-400">
              当前核和 ΣK =
              <span class="font-mono font-semibold" :class="Math.abs(sumK) < 1e-6 ? 'text-rose-600' : 'text-brand-700'">
                {{ sumK.toFixed(3) }}
              </span>
              （为 0 时提取差异/边缘，为 1 时做加权平均）
            </p>
            <div class="grid grid-cols-3 gap-1.5">
              <button
                v-for="m in displayModeOptions"
                :key="m.id"
                type="button"
                class="cursor-pointer rounded-lg border px-1 py-1.5 text-xs font-medium transition-colors"
                :class="
                  displayMode === m.id
                    ? 'border-brand-600 bg-brand-600 text-white'
                    : 'border-stone-200 bg-white text-stone-600 hover:border-brand-300'
                "
                :title="m.note"
                @click="displayMode = m.id"
              >
                {{ m.label }}
              </button>
            </div>
          </div>

          <div class="card space-y-2 p-4">
            <div class="flex items-center justify-between">
              <h3 class="text-xs font-semibold uppercase tracking-wider text-stone-400">
                手填卷积核
              </h3>
              <div class="flex gap-1.5">
                <button
                  type="button"
                  class="cursor-pointer rounded border border-stone-200 px-1.5 py-0.5 text-[11px] text-stone-500 hover:border-brand-300"
                  @click="clearKernel"
                >
                  清零
                </button>
                <button
                  type="button"
                  class="cursor-pointer rounded border border-stone-200 px-1.5 py-0.5 text-[11px] text-stone-500 hover:border-brand-300"
                  @click="setSize(kSize)"
                >
                  恒等
                </button>
              </div>
            </div>
            <div
              class="grid gap-1"
              :style="{ gridTemplateColumns: `repeat(${kSize}, minmax(0, 1fr))` }"
            >
              <input
                v-for="(_, i) in kernel"
                :key="i"
                v-model.number="kernel[i]"
                type="number"
                step="0.5"
                class="w-full rounded border border-stone-200 px-1 py-1 text-center font-mono text-xs text-stone-700 focus:border-brand-500 focus:outline-none"
              />
            </div>
            <p class="text-[11px] leading-relaxed text-stone-400">
              直接编辑任意权重，结果实时更新（每次修改后 0.12s 防抖重算）
            </p>
          </div>
        </div>

        <!-- 右侧显示区 -->
        <div class="space-y-4">
          <div class="card p-4">
            <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
              <p class="text-sm font-medium text-stone-700">
                卷积结果（点击图像定位滑动窗口）
              </p>
              <div class="flex items-center gap-2">
                <span class="text-xs" :class="busy ? 'text-brand-600' : 'text-stone-400'">
                  {{ busy ? '计算中…' : '实时更新' }}
                </span>
                <button
                  type="button"
                  class="cursor-pointer rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors"
                  :class="
                    playing
                      ? 'border-rose-500 bg-rose-500 text-white'
                      : 'border-brand-600 bg-brand-600 text-white'
                  "
                  @click="togglePlay"
                >
                  {{ playing ? '暂停' : '播放滑动动画' }}
                </button>
              </div>
            </div>

            <div
              v-if="loading"
              class="flex h-64 items-center justify-center text-sm text-stone-400"
            >
              加载中…
            </div>
            <div
              v-else-if="errorMsg"
              class="flex h-64 items-center justify-center px-4 text-center text-sm text-rose-500"
            >
              {{ errorMsg }}
            </div>
            <div v-else class="relative overflow-hidden rounded-lg bg-stone-100 ring-1 ring-stone-200">
              <canvas
                ref="resultCanvas"
                class="block max-h-[440px] w-full cursor-crosshair object-contain"
                @click="onCanvasClick"
              />
              <canvas
                v-if="srcData"
                ref="overlayCanvas"
                class="pointer-events-none absolute inset-0 h-full w-full object-contain"
              />
            </div>
            <p class="mt-2 text-xs leading-relaxed text-stone-400">
              黄色框为当前核窗口（{{ kSize }}×{{ kSize }}），点击图像任意位置查看该点的卷积计算明细，或播放动画让窗口自动滑动。
            </p>
          </div>

          <!-- 计算明细 -->
          <div class="card p-4">
            <h3 class="mb-3 text-xs font-semibold uppercase tracking-wider text-stone-400">
              窗口计算明细（以 R 通道为例，G/B 通道同理）
            </h3>
            <div v-if="detail" class="flex flex-wrap items-start gap-6">
              <div class="grid gap-1" :style="{ gridTemplateColumns: `repeat(${kSize}, minmax(0, 1fr))` }">
                <div
                  v-for="(v, i) in detail.win"
                  :key="'w' + i"
                  class="flex h-9 w-9 items-center justify-center rounded bg-stone-100 font-mono text-[11px] text-stone-700"
                >
                  {{ v }}
                </div>
                <p class="col-span-full mt-1 text-center text-[11px] text-stone-400">
                  原图窗口（位置 {{ detail.x }}, {{ detail.y }}）
                </p>
              </div>
              <p class="self-center font-mono text-lg text-stone-400">×</p>
              <div class="grid gap-1" :style="{ gridTemplateColumns: `repeat(${kSize}, minmax(0, 1fr))` }">
                <div
                  v-for="(v, i) in detail.kk"
                  :key="'k' + i"
                  class="flex h-9 w-9 items-center justify-center rounded font-mono text-[11px]"
                  :class="Number(v) >= 0 ? 'bg-brand-50 text-brand-800' : 'bg-rose-50 text-rose-700'"
                >
                  {{ v }}
                </div>
                <p class="col-span-full mt-1 text-center text-[11px] text-stone-400">
                  核权重{{ detail.normalized ? '（已归一化）' : '' }}
                </p>
              </div>
              <p class="self-center font-mono text-lg text-stone-400">=</p>
              <div class="grid gap-1" :style="{ gridTemplateColumns: `repeat(${kSize}, minmax(0, 1fr))` }">
                <div
                  v-for="(v, i) in detail.prod"
                  :key="'p' + i"
                  class="flex h-9 w-9 items-center justify-center rounded bg-stone-100 font-mono text-[11px] text-stone-600"
                >
                  {{ v }}
                </div>
                <p class="col-span-full mt-1 text-center text-[11px] text-stone-400">
                  逐元素乘积
                </p>
              </div>
              <div class="rounded-lg bg-stone-900 px-4 py-3 font-mono text-sm text-brand-100">
                Σ 乘积 = {{ detail.sum }}<br />
                显示值 = <span class="text-amber-300">{{ detail.output }}</span>
              </div>
            </div>
            <p v-else class="text-xs text-stone-400">加载图像后自动以中心点演示，或点击结果图选择位置</p>
          </div>
        </div>
      </div>
    </template>

    <!-- ================= 过程 Tab ================= -->
    <template #process>
      <div class="space-y-5">
        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">步骤 1：卷积的定义</h2>
          <p class="mb-3 text-sm leading-relaxed text-stone-600">
            用核 K 在图像 I 上滑动，输出每个位置为"核覆盖区域像素与核权重的乘加和"（课件 ch2.4）：
          </p>
          <div class="mb-3 overflow-x-auto rounded-lg bg-stone-900 px-4 py-3 font-mono text-sm text-brand-100">
            r(i,j) = Σ_m Σ_n I(i+m, j+n) · K(m, n)
          </div>
          <p class="text-xs leading-relaxed text-stone-400">
            严格数学意义上的卷积需要把核翻转 180°，图像处理中通常直接使用不翻转的"互相关"，效果等价于翻转核后的卷积。核的数值决定了图像被如何变换——这正是本页实验室的核心思想。
          </p>
        </div>

        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">步骤 2：核和的三种语义</h2>
          <div class="mb-3 grid gap-3 md:grid-cols-3">
            <div class="rounded-lg bg-stone-50 px-4 py-3">
              <p class="font-mono text-sm text-brand-700">ΣK = 1</p>
              <p class="mt-1 text-xs leading-relaxed text-stone-500">
                加权平均 → 平滑 / 模糊（均值核、高斯核）。输出亮度保持不变
              </p>
            </div>
            <div class="rounded-lg bg-stone-50 px-4 py-3">
              <p class="font-mono text-sm text-brand-700">ΣK = 0</p>
              <p class="mt-1 text-xs leading-relaxed text-stone-500">
                差分 → 提取差异 / 边缘（Sobel、拉普拉斯）。平坦区域输出为 0（黑）
              </p>
            </div>
            <div class="rounded-lg bg-stone-50 px-4 py-3">
              <p class="font-mono text-sm text-brand-700">|K| 较大</p>
              <p class="mt-1 text-xs leading-relaxed text-stone-500">
                放大差异 → 增强对比 / 锐化，过大时噪声也被放大
              </p>
            </div>
          </div>
          <p class="text-xs text-stone-500">
            演示页中当前核和
            <span class="font-mono font-semibold" :class="Math.abs(sumK) < 1e-6 ? 'text-rose-600' : 'text-brand-700'">
              ΣK = {{ sumK.toFixed(3) }}
            </span>
          </p>
        </div>

        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">步骤 3：经典预设核</h2>
          <div class="grid gap-4 md:grid-cols-2">
            <div class="rounded-lg bg-stone-50 p-4">
              <p class="mb-2 font-mono text-sm text-brand-700">均值模糊（ΣK=1）</p>
              <KernelMatrix :kernel="presets[1].kernel" :size="3" />
              <p class="mt-2 text-xs text-stone-500">每个邻域像素等权重，实现简单但边缘一起被模糊</p>
            </div>
            <div class="rounded-lg bg-stone-50 p-4">
              <p class="mb-2 font-mono text-sm text-brand-700">Sobel X（ΣK=0）</p>
              <KernelMatrix :kernel="presets[4].kernel" :size="3" />
              <p class="mt-2 text-xs text-stone-500">左右差分求水平梯度，检测垂直边缘；1,2,1 列起平滑噪声作用</p>
            </div>
            <div class="rounded-lg bg-stone-50 p-4">
              <p class="mb-2 font-mono text-sm text-brand-700">拉普拉斯（ΣK=0）</p>
              <KernelMatrix :kernel="presets[6].kernel" :size="3" />
              <p class="mt-2 text-xs text-stone-500">二阶差分，中心为正、四邻域为负，对噪声敏感</p>
            </div>
            <div class="rounded-lg bg-stone-50 p-4">
              <p class="mb-2 font-mono text-sm text-brand-700">浮雕（ΣK=1）</p>
              <KernelMatrix :kernel="presets[7].kernel" :size="3" />
              <p class="mt-2 text-xs text-stone-500">沿对角线差分，配合 +128 偏移显示产生立体浮雕效果</p>
            </div>
          </div>
        </div>

        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">步骤 4：边界处理（padding）</h2>
          <div class="mb-3 grid gap-3 md:grid-cols-3">
            <div class="rounded-lg bg-stone-50 px-4 py-3">
              <p class="font-mono text-sm text-brand-700">valid</p>
              <p class="mt-1 text-xs text-stone-500">只计算核完全落在图像内的位置，输出尺寸变小 (W−k+1)×(H−k+1)</p>
            </div>
            <div class="rounded-lg bg-stone-50 px-4 py-3">
              <p class="font-mono text-sm text-brand-700">same（本页采用）</p>
              <p class="mt-1 text-xs text-stone-500">输出与输入同尺寸，边界像素用"最近像素复制"延拓补足</p>
            </div>
            <div class="rounded-lg bg-stone-50 px-4 py-3">
              <p class="font-mono text-sm text-brand-700">full</p>
              <p class="mt-1 text-xs text-stone-500">核只要与图像有重叠就计算，输出尺寸变大 (W+k−1)×(H+k−1)</p>
            </div>
          </div>
        </div>

        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">步骤 5：计算量</h2>
          <p class="text-sm leading-relaxed text-stone-600">
            一次卷积需要 W×H×k² 次乘加，彩色图像三通道各自卷积再汇总，即 3 倍。以当前图像（{{ srcData ? srcData.width + '×' + srcData.height : '—' }}，k={{ kSize }}）为例约
            <span class="font-mono font-semibold text-brand-700">
              {{ srcData ? (srcData.width * srcData.height * kSize * kSize * 3).toLocaleString() : '—' }}
            </span>
            次乘加。深度学习中的卷积层本质就是大量可学习核的并行卷积，GPU 因此成为标配。高斯核等可分离核可拆成两个一维核（k² → 2k），是重要的加速技巧。
          </p>
        </div>
      </div>
    </template>

    <!-- ================= 数据与代码 Tab ================= -->
    <template #code>
      <div class="space-y-4">
        <div v-for="s in codeSnippets" :key="s.title" class="card p-5">
          <h2 class="mb-2 text-base font-semibold text-ink">{{ s.title }}</h2>
          <pre class="overflow-x-auto rounded-lg bg-stone-900 px-4 py-3 font-mono text-xs leading-relaxed text-brand-100">{{ s.code }}</pre>
        </div>
      </div>
    </template>
  </AlgorithmPage>
</template>
