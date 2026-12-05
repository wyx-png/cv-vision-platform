<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import AlgorithmPage from '@/components/AlgorithmPage.vue'
import DataSetPicker, { type DataSetItem } from '@/components/DataSetPicker.vue'
import ImageUploader from '@/components/ImageUploader.vue'
import ImageCanvas from '@/components/ImageCanvas.vue'
import KernelMatrix from '@/components/KernelMatrix.vue'
import ParamSlider from '@/components/ParamSlider.vue'
import { getAlgorithm } from '@/config/algorithms'
import {
  loadImage,
  imageToImageData,
  gradientRoberts,
  gradientSobel,
  gradientPrewitt,
  laplaceEdge,
  absFloatToImageData,
  thresholdMagnitude,
  directionHueImage,
  canny,
  type GradientResult,
  type CannySteps,
  ROBERTS_X,
  ROBERTS_Y,
  SOBEL_X,
  SOBEL_Y,
  PREWITT_X,
  PREWITT_Y,
  LAPLACE_4,
} from '@/lib/image'

const meta = getAlgorithm('edge-detection')!

const BASE = import.meta.env.BASE_URL + 'datasets/'

const datasetItems: DataSetItem[] = [
  { id: 'shapes', name: '几何形状（合成）', url: BASE + 'gen_shapes.png', note: '轮廓清晰，边缘教科书效果', builtin: true },
  { id: 'airport', name: '候机大厅（实拍）', url: BASE + 'scene_airport.png', note: '纹理丰富，边缘密集', builtin: true },
  { id: 'face', name: '人像（课件人脸库）', url: BASE + 'face_abbas.png', note: '五官轮廓 + 平滑背景', builtin: true },
  { id: 'rainbow', name: '彩虹色带', url: BASE + 'gen_rainbow.png', note: '几乎无边缘，对比鲜明', builtin: true },
]

const selected = ref('shapes')
const loading = ref(false)
const errorMsg = ref('')
const srcData = ref<ImageData | null>(null)

// ---------- 算子参数 ----------
type Operator = 'roberts' | 'sobel' | 'prewitt' | 'laplace'

const operatorOptions: { id: Operator; name: string; note: string }[] = [
  { id: 'roberts', name: 'Roberts', note: '2×2 对角差分' },
  { id: 'sobel', name: 'Sobel', note: '差分+平滑，抗噪' },
  { id: 'prewitt', name: 'Prewitt', note: '平均差分，简单' },
  { id: 'laplace', name: 'Laplace', note: '二阶，过零点' },
]

const operator = ref<Operator>('sobel')
const threshold = ref(60)

// ---------- 数据加载 ----------
async function loadFromUrl(url: string) {
  loading.value = true
  errorMsg.value = ''
  try {
    const img = await loadImage(url)
    srcData.value = imageToImageData(img, 480)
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

// ---------- 算子计算（防抖） ----------
const busy = ref(false)
const robertsRes = ref<GradientResult | null>(null)
const sobelRes = ref<GradientResult | null>(null)
const prewittRes = ref<GradientResult | null>(null)
const laplaceRes = ref<ImageData | null>(null)

const sigma = ref(1.4)
const low = ref(30)
const high = ref(90)
const cannyRes = ref<CannySteps | null>(null)

/** 重新计算全部算子结果（切换图像时） */
function computeAll() {
  const src = srcData.value
  if (!src) return
  robertsRes.value = gradientRoberts(src)
  sobelRes.value = gradientSobel(src)
  prewittRes.value = gradientPrewitt(src)
  laplaceRes.value = laplaceEdge(src)
  cannyRes.value = canny(src, sigma.value, low.value, high.value)
}

let fullTimer: number | undefined

function scheduleFull() {
  window.clearTimeout(fullTimer)
  busy.value = true
  fullTimer = window.setTimeout(() => {
    computeAll()
    busy.value = false
  }, 120)
}

watch(srcData, scheduleFull)

// Canny 参数变化只重算 Canny（更轻量）
let cannyTimer: number | undefined

function scheduleCanny() {
  window.clearTimeout(cannyTimer)
  cannyTimer = window.setTimeout(() => {
    const src = srcData.value
    if (src) cannyRes.value = canny(src, sigma.value, low.value, high.value)
  }, 80)
}

watch([sigma, low, high], scheduleCanny)

// ---------- 派生结果 ----------
/** 当前算子的梯度结果（一阶算子） */
const currentGrad = computed<GradientResult | null>(() => {
  if (operator.value === 'roberts') return robertsRes.value
  if (operator.value === 'sobel') return sobelRes.value
  if (operator.value === 'prewitt') return prewittRes.value
  return null
})

/** 当前算子的幅值图（Laplace 无方向，直接是幅值） */
const currentMag = computed<ImageData | null>(() => {
  if (operator.value === 'laplace') return laplaceRes.value
  return currentGrad.value ? currentGrad.value.mag : null
})

/** 当前算子 Gx 绝对值显示图 */
const gxImg = computed<ImageData | null>(() => {
  const g = currentGrad.value
  return g ? absFloatToImageData(g.gx, g.mag.width, g.mag.height) : null
})

/** 当前算子 Gy 绝对值显示图 */
const gyImg = computed<ImageData | null>(() => {
  const g = currentGrad.value
  return g ? absFloatToImageData(g.gy, g.mag.width, g.mag.height) : null
})

/** 梯度方向可视化：色相=方向，明度=强度 */
const dirImg = computed<ImageData | null>(() => {
  const g = currentGrad.value
  return g ? directionHueImage(g.angle, g.gx, g.mag.width, g.mag.height) : null
})

/** 阈值二值化结果 */
const binImg = computed<ImageData | null>(() => {
  const mag = currentMag.value
  return mag ? thresholdMagnitude(mag, threshold.value) : null
})

/** 二值图中边缘像素占比 */
const edgeRatio = computed(() => {
  const img = binImg.value
  if (!img) return 0
  let n = 0
  for (let i = 0; i < img.data.length; i += 4) {
    if (img.data[i] === 255) n++
  }
  return ((n / (img.width * img.height)) * 100).toFixed(1)
})

// ---------- Canny 四步分步播放 ----------
const cannyStep = ref(0)
const cannyPlaying = ref(false)
let stepTimer: number | undefined

const cannyStages = computed(() => [
  { key: 'smooth', title: '① 高斯平滑', desc: 'σ=' + sigma.value.toFixed(1) + ' 抑制噪声', data: cannyRes.value ? cannyRes.value.smooth : null },
  { key: 'mag', title: '② 梯度幅值', desc: 'Sobel 求 |∇I| 与方向 θ', data: cannyRes.value ? cannyRes.value.mag : null },
  { key: 'nms', title: '③ 非极大值抑制', desc: '沿梯度方向细化成细线', data: cannyRes.value ? cannyRes.value.nms : null },
  { key: 'result', title: '④ 双阈值 + 滞后', desc: 'low=' + low.value + ' high=' + high.value + ' 连接成边缘', data: cannyRes.value ? cannyRes.value.result : null },
])

function toggleCannyPlay() {
  cannyPlaying.value = !cannyPlaying.value
  if (cannyPlaying.value) {
    cannyStep.value = 0
    stepTimer = window.setInterval(() => {
      cannyStep.value = (cannyStep.value + 1) % 4
    }, 1300)
  } else {
    window.clearInterval(stepTimer)
  }
}

/** 点击数字跳转指定步骤（同时停止自动播放） */
function jumpCannyStep(i: number) {
  cannyPlaying.value = false
  window.clearInterval(stepTimer)
  cannyStep.value = i
}

onUnmounted(() => window.clearInterval(stepTimer))

// ---------- 数据与代码 Tab ----------
const codeSnippets = [
  {
    title: 'Sobel 梯度（一阶算子核心）',
    code: `// 灰度图分别与 Gx / Gy 核卷积
for (let y = 0; y < h; y++)
  for (let x = 0; x < w; x++) {
    let sx = 0, sy = 0
    for (let ky = 0; ky < 3; ky++)
      for (let kx = 0; kx < 3; kx++) {
        const v = gray(x + kx - 1, y + ky - 1) // 边界复制
        sx += SOBEL_X[ky * 3 + kx] * v          // 水平差分
        sy += SOBEL_Y[ky * 3 + kx] * v          // 垂直差分
      }
    mag(x, y)  = Math.hypot(sx, sy)             // 幅值
    theta(x,y) = Math.atan2(sy, sx)             // 方向
  }`,
  },
  {
    title: '非极大值抑制（方向量化到 4 扇区）',
    code: `// 梯度方向量化后，与梯度方向上的两个邻居比较
const a = ((theta * 180 / Math.PI) + 360) % 180
let n1, n2
if      (a < 22.5 || a >= 157.5) { n1 = 左;  n2 = 右  }  // 0°
else if (a < 67.5)               { n1 = 右上; n2 = 左下 }  // 45°
else if (a < 112.5)              { n1 = 上;  n2 = 下  }  // 90°
else                             { n1 = 左上; n2 = 右下 }  // 135°
// 不是局部极大值 → 置 0（抑制掉宽边缘的"斜坡"）
nms(x, y) = (mag >= mag[n1] && mag >= mag[n2]) ? mag : 0`,
  },
  {
    title: '双阈值 + 滞后连接（8 邻域 BFS）',
    code: `const strong = []                 // 强边缘队列
for (p of pixels)
  if (nms[p] >= high) { strong[p] = 1; queue.push(p) }
while (queue.length) {              // 8 邻域扩散
  const p = queue.pop()
  for (q of neighbors8(p))
    if (strong[q] === 0 && nms[q] >= low) {  // 弱边缘且连通
      strong[q] = 1                          // 升为强边缘
      queue.push(q)
    }
}
out(p) = strong[p] ? 255 : 0`,
  },
  {
    title: 'Canny 管线总览（四步串联）',
    code: `function canny(src, sigma, low, high) {
  const smooth = gaussianFilter(src, 5, sigma) // ① 去噪
  const grad   = gradientSobel(smooth)         // ② 梯度幅值+方向
  const nms    = nonMaxSuppress(grad)          // ③ 细化边缘
  return hysteresisConnect(nms, low, high)     // ④ 双阈值+滞后
}`,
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
              算子选择
            </h3>
            <div class="grid grid-cols-2 gap-1.5">
              <button
                v-for="op in operatorOptions"
                :key="op.id"
                type="button"
                class="cursor-pointer rounded-lg border px-1 py-1.5 text-xs font-medium transition-colors"
                :class="
                  operator === op.id
                    ? 'border-brand-600 bg-brand-600 text-white'
                    : 'border-stone-200 bg-white text-stone-600 hover:border-brand-300'
                "
                :title="op.note"
                @click="operator = op.id"
              >
                {{ op.name }}
              </button>
            </div>
            <p class="text-[11px] leading-relaxed text-stone-400">
              一阶算子（Roberts/Sobel/Prewitt）求梯度幅值；Laplace 为二阶算子。右侧对比图中点击任意算子也可切换。
            </p>
          </div>

          <div class="card space-y-3 p-4">
            <h3 class="text-xs font-semibold uppercase tracking-wider text-stone-400">
              阈值二值化
            </h3>
            <ParamSlider v-model="threshold" label="边缘阈值" :min="0" :max="255" :step="1" />
            <p class="text-[11px] leading-relaxed text-stone-400">
              幅值 ≥ 阈值判为边缘。当前边缘像素占比
              <span class="font-mono font-semibold text-brand-700">{{ edgeRatio }}%</span>
              ，阈值越低边缘越多、噪声越明显。
            </p>
          </div>

          <div class="card space-y-3 p-4">
            <h3 class="text-xs font-semibold uppercase tracking-wider text-stone-400">
              Canny 参数
            </h3>
            <ParamSlider v-model="sigma" label="高斯 σ" :min="0.5" :max="3" :step="0.1" />
            <ParamSlider v-model="low" label="低阈值 low" :min="0" :max="high - 1" :step="1" />
            <ParamSlider v-model="high" label="高阈值 high" :min="low + 1" :max="255" :step="1" />
            <button
              type="button"
              class="w-full cursor-pointer rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors"
              :class="
                cannyPlaying
                  ? 'border-rose-500 bg-rose-500 text-white'
                  : 'border-brand-600 bg-brand-600 text-white'
              "
              @click="toggleCannyPlay"
            >
              {{ cannyPlaying ? '暂停分步播放' : '▶ Canny 四步分步播放' }}
            </button>
          </div>
        </div>

        <!-- 右侧显示区 -->
        <div class="space-y-5">
          <div class="card p-4">
            <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h3 class="text-xs font-semibold uppercase tracking-wider text-stone-400">
                算子对比（点击切换）
              </h3>
              <span class="text-xs" :class="busy ? 'text-brand-600' : 'text-stone-400'">
                {{ busy ? '计算中…' : '实时更新' }}
              </span>
            </div>
            <div v-if="loading" class="flex h-64 items-center justify-center text-sm text-stone-400">
              加载中…
            </div>
            <div
              v-else-if="errorMsg"
              class="flex h-64 items-center justify-center px-4 text-center text-sm text-rose-500"
            >
              {{ errorMsg }}
            </div>
            <div v-else class="grid gap-4 sm:grid-cols-2">
              <button
                type="button"
                class="cursor-pointer rounded-xl border-2 p-2 text-left transition-all"
                :class="
                  operator === 'roberts'
                    ? 'border-amber-500 bg-amber-50'
                    : 'border-transparent hover:border-stone-300'
                "
                @click="operator = 'roberts'"
              >
                <p class="mb-1.5 text-xs font-semibold text-stone-700">
                  Roberts（2×2 对角差分）
                </p>
                <ImageCanvas :data="robertsRes ? robertsRes.mag : null" />
              </button>
              <button
                type="button"
                class="cursor-pointer rounded-xl border-2 p-2 text-left transition-all"
                :class="
                  operator === 'sobel'
                    ? 'border-amber-500 bg-amber-50'
                    : 'border-transparent hover:border-stone-300'
                "
                @click="operator = 'sobel'"
              >
                <p class="mb-1.5 text-xs font-semibold text-stone-700">
                  Sobel（差分 × 平滑，抗噪）
                </p>
                <ImageCanvas :data="sobelRes ? sobelRes.mag : null" />
              </button>
              <button
                type="button"
                class="cursor-pointer rounded-xl border-2 p-2 text-left transition-all"
                :class="
                  operator === 'prewitt'
                    ? 'border-amber-500 bg-amber-50'
                    : 'border-transparent hover:border-stone-300'
                "
                @click="operator = 'prewitt'"
              >
                <p class="mb-1.5 text-xs font-semibold text-stone-700">
                  Prewitt（平均差分）
                </p>
                <ImageCanvas :data="prewittRes ? prewittRes.mag : null" />
              </button>
              <button
                type="button"
                class="cursor-pointer rounded-xl border-2 p-2 text-left transition-all"
                :class="
                  operator === 'laplace'
                    ? 'border-amber-500 bg-amber-50'
                    : 'border-transparent hover:border-stone-300'
                "
                @click="operator = 'laplace'"
              >
                <p class="mb-1.5 text-xs font-semibold text-stone-700">
                  Laplace（二阶，对噪声敏感）
                </p>
                <ImageCanvas :data="laplaceRes" />
              </button>
            </div>
          </div>

          <div class="card p-4">
            <h3 class="mb-3 text-xs font-semibold uppercase tracking-wider text-stone-400">
              梯度分解（当前算子：{{ operatorOptions.find((o) => o.id === operator)?.name }}）
            </h3>
            <div v-if="operator === 'laplace'" class="rounded-lg bg-stone-50 px-4 py-3 text-xs leading-relaxed text-stone-500">
              拉普拉斯是各向同性的二阶算子，只有幅值 |∇²I| 而没有方向信息；边缘对应二阶导数的过零点，对噪声非常敏感，实际使用前通常先做高斯平滑（LoG 算子）。
            </div>
            <div v-else class="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <ImageCanvas :data="gxImg" label="Gx（水平差分，检测垂直边缘）" />
              <ImageCanvas :data="gyImg" label="Gy（垂直差分，检测水平边缘）" />
              <ImageCanvas :data="currentMag" label="|∇I| = sqrt(Gx² + Gy²) 幅值" />
              <ImageCanvas :data="dirImg" label="方向 θ = atan2(Gy, Gx)（色相编码）" />
            </div>
            <div v-if="operator !== 'laplace'" class="mt-2 flex items-center gap-2 text-[11px] text-stone-400">
              <span
                class="inline-block h-4 w-8 rounded-full"
                style="background: conic-gradient(#ef4444, #84cc16, #06b6d4, #a855f7, #ef4444)"
              ></span>
              方向色环：红=0°(→)，黄绿=90°(↓)，青=180°(←)，紫=270°(↑)；越亮幅值越强
            </div>
          </div>

          <div class="card p-4">
            <h3 class="mb-3 text-xs font-semibold uppercase tracking-wider text-stone-400">
              阈值二值化结果（阈值 = {{ threshold }}）
            </h3>
            <ImageCanvas :data="binImg" :label="'幅值 ≥ 阈值 → 白色边缘，边缘像素占比 ' + edgeRatio + '%'" />
          </div>

          <div class="card p-4">
            <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h3 class="text-xs font-semibold uppercase tracking-wider text-stone-400">
                Canny 四步管线（当前高亮第 {{ cannyStep + 1 }} 步）
              </h3>
              <div class="flex items-center gap-1.5">
                <button
                  v-for="(_, i) in cannyStages"
                  :key="i"
                  type="button"
                  class="cursor-pointer rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors"
                  :class="
                    cannyStep === i
                      ? 'border-amber-500 bg-amber-500 text-white'
                      : 'border-stone-200 bg-white text-stone-500 hover:border-amber-300'
                  "
                  @click="jumpCannyStep(i)"
                >
                  {{ i + 1 }}
                </button>
              </div>
            </div>
            <div class="grid gap-4 sm:grid-cols-2">
              <div
                v-for="(s, i) in cannyStages"
                :key="s.key"
                class="relative rounded-xl border-2 p-2 transition-all"
                :class="cannyStep === i ? 'border-amber-500 bg-amber-50' : 'border-transparent'"
              >
                <span
                  class="absolute left-3 top-3 z-10 rounded-full px-2 py-0.5 text-[10px] font-bold text-white"
                  :class="cannyStep === i ? 'bg-amber-500' : 'bg-stone-400'"
                >
                  {{ s.title }}
                </span>
                <ImageCanvas :data="s.data" :label="s.desc" />
              </div>
            </div>
            <p class="mt-2 text-xs leading-relaxed text-stone-400">
              点击上方数字可跳转任意步骤；"分步播放"每 1.3s 前进一步。调节 σ / low / high 后第 ②④ 步结果实时更新。
            </p>
          </div>
        </div>
      </div>
    </template>

    <!-- ================= 过程 Tab ================= -->
    <template #process>
      <div class="space-y-5">
        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">步骤 1：什么是边缘</h2>
          <p class="mb-3 text-sm leading-relaxed text-stone-600">
            边缘是图像中灰度发生剧烈变化的位置。沿边缘法线方向看灰度剖面：一阶导数在边缘处取得极大值，二阶导数在边缘处过零点——这就是一阶算子与二阶算子的理论依据（课件 ch2 边缘检测）。
          </p>
          <div class="grid gap-4 sm:grid-cols-3">
            <div class="rounded-lg bg-stone-50 p-3">
              <svg viewBox="0 0 200 110" class="w-full">
                <line x1="10" y1="100" x2="190" y2="100" stroke="#a8a29e" stroke-width="1" />
                <polyline points="10,90 100,90 100,20 190,20" fill="none" stroke="#0f766e" stroke-width="2.5" />
              </svg>
              <p class="mt-1 text-center text-xs text-stone-500">灰度剖面 f(x)：阶跃变化</p>
            </div>
            <div class="rounded-lg bg-stone-50 p-3">
              <svg viewBox="0 0 200 110" class="w-full">
                <line x1="10" y1="100" x2="190" y2="100" stroke="#a8a29e" stroke-width="1" />
                <polyline points="10,90 96,90" fill="none" stroke="#0f766e" stroke-width="2.5" />
                <polyline points="100,15 100,90" fill="none" stroke="#0f766e" stroke-width="2.5" />
                <polyline points="104,90 190,90" fill="none" stroke="#0f766e" stroke-width="2.5" />
              </svg>
              <p class="mt-1 text-center text-xs text-stone-500">一阶导数 f'(x)：边缘处极大值</p>
            </div>
            <div class="rounded-lg bg-stone-50 p-3">
              <svg viewBox="0 0 200 110" class="w-full">
                <line x1="10" y1="50" x2="190" y2="50" stroke="#a8a29e" stroke-width="1" />
                <polyline points="10,50 96,50" fill="none" stroke="#0f766e" stroke-width="2.5" />
                <polyline points="96,50 100,15 100,85 104,50" fill="none" stroke="#0f766e" stroke-width="2.5" />
                <polyline points="104,50 190,50" fill="none" stroke="#0f766e" stroke-width="2.5" />
              </svg>
              <p class="mt-1 text-center text-xs text-stone-500">二阶导数 f''(x)：边缘处过零点</p>
            </div>
          </div>
        </div>

        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">步骤 2：一阶差分算子（梯度）</h2>
          <div class="mb-4 overflow-x-auto rounded-lg bg-stone-900 px-4 py-3 font-mono text-sm text-brand-100">
            Gx = ∂I/∂x &nbsp;&nbsp; Gy = ∂I/∂y<br />
            |∇I| = sqrt(Gx² + Gy²) &nbsp;&nbsp;&nbsp; θ = atan2(Gy, Gx)
          </div>
          <div class="grid gap-4 md:grid-cols-3">
            <div class="rounded-lg bg-stone-50 p-4">
              <p class="mb-2 font-mono text-sm text-brand-700">Roberts（2×2 对角差分）</p>
              <div class="mb-1 flex items-center gap-2">
                <KernelMatrix :kernel="ROBERTS_X" :size="2" :digits="0" />
                <span class="text-xs text-stone-400">Gx</span>
              </div>
              <div class="flex items-center gap-2">
                <KernelMatrix :kernel="ROBERTS_Y" :size="2" :digits="0" />
                <span class="text-xs text-stone-400">Gy</span>
              </div>
              <p class="mt-2 text-xs text-stone-500">最简单的差分，2×2 无中心点，对噪声最敏感</p>
            </div>
            <div class="rounded-lg bg-stone-50 p-4">
              <p class="mb-2 font-mono text-sm text-brand-700">Sobel（差分 × 平滑）</p>
              <div class="mb-1 flex items-center gap-2">
                <KernelMatrix :kernel="SOBEL_X" :size="3" :digits="0" />
                <span class="text-xs text-stone-400">Gx</span>
              </div>
              <div class="flex items-center gap-2">
                <KernelMatrix :kernel="SOBEL_Y" :size="3" :digits="0" />
                <span class="text-xs text-stone-400">Gy</span>
              </div>
              <p class="mt-2 text-xs text-stone-500">
                纵向的 1,2,1 对正交方向做加权平均，先平滑再差分——所以 Sobel 比 Roberts/Prewitt 更抗噪（课件提问）
              </p>
            </div>
            <div class="rounded-lg bg-stone-50 p-4">
              <p class="mb-2 font-mono text-sm text-brand-700">Prewitt（平均差分）</p>
              <div class="mb-1 flex items-center gap-2">
                <KernelMatrix :kernel="PREWITT_X" :size="3" :digits="0" />
                <span class="text-xs text-stone-400">Gx</span>
              </div>
              <div class="flex items-center gap-2">
                <KernelMatrix :kernel="PREWITT_Y" :size="3" :digits="0" />
                <span class="text-xs text-stone-400">Gy</span>
              </div>
              <p class="mt-2 text-xs text-stone-500">结构与 Sobel 相同，平滑系数为 1（等权平均），计算更简单但抗噪稍弱</p>
            </div>
          </div>
          <p class="mt-4 text-xs leading-relaxed text-stone-500">
            三个算子的核和都为 0：平坦区域（无灰度变化）输出 0（黑），只在灰度变化处输出非零——这正是"核和为 0 → 提取差异"的体现（见卷积实验室）。幅值通常按整图最大值归一化到 0-255 显示，再通过阈值二值化得到边缘图。
          </p>
        </div>

        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">步骤 3：拉普拉斯二阶算子</h2>
          <div class="mb-3 flex items-center gap-3">
            <KernelMatrix :kernel="LAPLACE_4" :size="3" :digits="0" />
            <p class="text-sm text-stone-600">
              ∇²I = ∂²I/∂x² + ∂²I/∂y² ≈ 4·f(x,y) − 上 − 下 − 左 − 右
            </p>
          </div>
          <p class="text-sm leading-relaxed text-stone-600">
            二阶算子定位的是导数过零点而非极大值，响应各向同性（不区分方向）。由于二阶差分对噪声放大更严重，通常先做高斯平滑再求拉普拉斯，即 LoG（高斯拉普拉斯）算子；也可先平滑再与一阶差分结合（即 Canny 的思路）。
          </p>
        </div>

        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">步骤 4：Canny 边缘检测（四步）</h2>
          <div class="mb-4 grid gap-3 md:grid-cols-2">
            <div class="rounded-lg bg-stone-50 px-4 py-3">
              <p class="font-mono text-sm text-brand-700">① 高斯平滑</p>
              <p class="mt-1 text-xs leading-relaxed text-stone-500">
                用 σ 可调的高斯核去噪。σ 越大去噪越强，但边缘被平滑变模糊、细节丢失；σ 越小保留细节越多，噪声边缘也越多
              </p>
            </div>
            <div class="rounded-lg bg-stone-50 px-4 py-3">
              <p class="font-mono text-sm text-brand-700">② 梯度计算</p>
              <p class="mt-1 text-xs leading-relaxed text-stone-500">
                Sobel 求幅值 |∇I| 与方向 θ。噪声点的梯度也可能很大，仅靠幅值无法区分真实边缘
              </p>
            </div>
            <div class="rounded-lg bg-stone-50 px-4 py-3">
              <p class="font-mono text-sm text-brand-700">③ 非极大值抑制（NMS）</p>
              <p class="mt-1 text-xs leading-relaxed text-stone-500">
                方向量化到 4 个扇区（0°/45°/90°/135°），每个像素与梯度方向上的两个邻居比较，非极大值置 0——把"斜坡状"的粗边缘细化成 1 像素宽的细线
              </p>
            </div>
            <div class="rounded-lg bg-stone-50 px-4 py-3">
              <p class="font-mono text-sm text-brand-700">④ 双阈值 + 滞后连接</p>
              <p class="mt-1 text-xs leading-relaxed text-stone-500">
                幅值 ≥ high 为强边缘，直接保留；low ~ high 为弱边缘，只有与强边缘 8 邻域连通时才保留；&lt; low 丢弃。滞后机制让弱边缘"搭车"强边缘，既滤除噪声又不断裂
              </p>
            </div>
          </div>
          <p class="text-xs leading-relaxed text-stone-500">
            与单阈值二值化相比，双阈值 + 滞后连接是 Canny 的核心优势：高阈值保证边缘可信（少噪声），低阈值 + 连通性保证边缘连续（不断裂）。演示页可对比"阈值二值化"与"Canny ④"在相同边缘密度下的连续性差异。
          </p>
        </div>

        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">步骤 5：边缘方向的量化</h2>
          <p class="text-sm leading-relaxed text-stone-600">
            梯度方向 θ 是连续值，NMS 需要知道"沿哪个方向比较邻居"。工程实现把 0-180° 量化到 4 个扇区（方向对称，θ 与 θ+180° 等价），每个扇区对应一组对角/水平/垂直邻居：
          </p>
          <div class="mb-3 mt-3 grid gap-2 font-mono text-xs md:grid-cols-4">
            <div class="rounded-lg bg-stone-50 px-3 py-2 text-stone-600">0° 扇区 → 比较左右邻居</div>
            <div class="rounded-lg bg-stone-50 px-3 py-2 text-stone-600">45° 扇区 → 比较左上/右下</div>
            <div class="rounded-lg bg-stone-50 px-3 py-2 text-stone-600">90° 扇区 → 比较上下邻居</div>
            <div class="rounded-lg bg-stone-50 px-3 py-2 text-stone-600">135° 扇区 → 比较右上/左下</div>
          </div>
          <p class="text-xs leading-relaxed text-stone-500">
            注意区分梯度方向与边缘方向：梯度方向垂直于边缘走向。演示页"方向色相编码"图展示的正是梯度方向 θ 的空间分布。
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
