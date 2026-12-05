<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import AlgorithmPage from '@/components/AlgorithmPage.vue'
import DataSetPicker, { type DataSetItem } from '@/components/DataSetPicker.vue'
import ImageUploader from '@/components/ImageUploader.vue'
import ParamSlider from '@/components/ParamSlider.vue'
import ImageCanvas from '@/components/ImageCanvas.vue'
import HistogramChart from '@/components/HistogramChart.vue'
import KernelMatrix from '@/components/KernelMatrix.vue'
import { getAlgorithm } from '@/config/algorithms'
import {
  loadImage,
  imageToImageData,
  toGrayscale,
  computeHistogram,
  cloneImageData,
  equalizeHistogram,
  equalizeHistogramColor,
  clahe,
  gammaCorrect,
  laplacianSharpen,
  unsharpMask,
} from '@/lib/image'

const meta = getAlgorithm('image-enhancement')!

const BASE = import.meta.env.BASE_URL + 'datasets/'

const datasetItems: DataSetItem[] = [
  { id: 'lowcontrast', name: '低对比度', url: BASE + 'scene_airport_lowcontrast.png', note: '均衡化效果明显', builtin: true },
  { id: 'dark', name: '暗光欠曝', url: BASE + 'scene_airport_dark.png', note: '适合伽马校正', builtin: true },
  { id: 'hazy', name: '雾霾朦胧', url: BASE + 'scene_airport_hazy.png', note: '适合均衡/CLAHE', builtin: true },
  { id: 'airport', name: '原图（参照）', url: BASE + 'scene_airport.png', note: '实拍照片', builtin: true },
]

const selected = ref('lowcontrast')
const loading = ref(false)
const errorMsg = ref('')
const srcData = ref<ImageData | null>(null)

// ---------- 方法参数 ----------
type MethodId = 'equalize' | 'clahe' | 'gamma' | 'sharpen'
const methodOptions: { id: MethodId; label: string }[] = [
  { id: 'equalize', label: '直方图均衡化' },
  { id: 'clahe', label: 'CLAHE' },
  { id: 'gamma', label: '伽马校正' },
  { id: 'sharpen', label: '锐化' },
]
const methodNames: Record<MethodId, string> = {
  equalize: '直方图均衡化',
  clahe: 'CLAHE',
  gamma: '伽马校正',
  sharpen: '锐化',
}
const method = ref<MethodId>('equalize')
const equalMode = ref<'gray' | 'color'>('gray')
const tileSize = ref(16)
const clipLimit = ref(2)
const gamma = ref(1)
const sharpenMode = ref<'laplacian' | 'usm'>('laplacian')
const sharpenK = ref(1.2)

const equalModeOptions: { id: 'gray' | 'color'; label: string }[] = [
  { id: 'gray', label: '灰度输出' },
  { id: 'color', label: '彩色（均衡 V）' },
]
const sharpenModeOptions: { id: 'laplacian' | 'usm'; label: string }[] = [
  { id: 'laplacian', label: '拉普拉斯' },
  { id: 'usm', label: '反锐化掩模' },
]

const busy = ref(false)
const processed = ref<ImageData | null>(null)

// ---------- 数据加载 ----------
async function loadFromUrl(url: string) {
  loading.value = true
  errorMsg.value = ''
  try {
    const img = await loadImage(url)
    srcData.value = imageToImageData(img, 640)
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

// ---------- 增强处理（防抖） ----------
function applyMethod(src: ImageData): ImageData {
  switch (method.value) {
    case 'equalize':
      return equalMode.value === 'gray' ? equalizeHistogram(src) : equalizeHistogramColor(src)
    case 'clahe':
      return clahe(src, tileSize.value, clipLimit.value)
    case 'gamma':
      return gammaCorrect(src, gamma.value)
    case 'sharpen':
      return sharpenMode.value === 'laplacian'
        ? laplacianSharpen(src, sharpenK.value)
        : unsharpMask(src, sharpenK.value, 5, 1.2)
    default:
      return cloneImageData(src)
  }
}

let timer: number | undefined

function schedule() {
  window.clearTimeout(timer)
  busy.value = true
  timer = window.setTimeout(() => {
    if (srcData.value) processed.value = applyMethod(srcData.value)
    busy.value = false
  }, 80)
}

watch([srcData, method, equalMode, tileSize, clipLimit, gamma, sharpenMode, sharpenK], schedule)

// ---------- 处理前后直方图联动 ----------
const beforeHist = computed<number[]>(() => {
  if (!srcData.value) return new Array<number>(256).fill(0)
  return computeHistogram(toGrayscale(srcData.value), 'gray')
})

const afterHist = computed<number[]>(() => {
  if (!processed.value) return new Array<number>(256).fill(0)
  return computeHistogram(toGrayscale(processed.value), 'gray')
})

// ---------- 过程 Tab：实时计算示例 ----------
/** 当前图像灰度直方图的 CDF 映射示例（均衡化） */
const cdfExample = computed(() => {
  const d = srcData.value
  if (!d) return null
  const bins = computeHistogram(toGrayscale(d), 'gray')
  const total = d.width * d.height
  const cdf = new Float32Array(256)
  let acc = 0
  for (let i = 0; i < 256; i++) {
    acc += bins[i]
    cdf[i] = acc
  }
  let cdfMin = 0
  for (let i = 0; i < 256; i++) {
    if (cdf[i] > 0) {
      cdfMin = cdf[i]
      break
    }
  }
  const denom = Math.max(1, total - cdfMin)
  return [50, 100, 150, 200].map((r) => ({
    r,
    count: bins[r],
    s: Math.round(((cdf[r] - cdfMin) / denom) * 255),
  }))
})

/** 伽马曲线对照表（当前 γ） */
const gammaTable = computed(() =>
  [0, 64, 128, 192, 255].map((v) => ({
    input: v,
    output: Math.round(255 * Math.pow(v / 255, gamma.value)),
  })),
)

/** 当前 CLAHE 分块数 */
const claheInfo = computed(() => {
  const d = srcData.value
  if (!d) return null
  return { x: Math.ceil(d.width / tileSize.value), y: Math.ceil(d.height / tileSize.value) }
})

/** 拉普拉斯 4 邻域算子模板 */
const laplacianKernel = [0, -1, 0, -1, 4, -1, 0, -1, 0]

// ---------- 数据与代码 Tab：核心实现 ----------
const codeSnippets = [
  {
    title: '直方图均衡化',
    code: `// 直方图均衡化：按累积分布函数 CDF 映射灰度级
hist = 统计 256 级灰度直方图（每级像素数 n_j，总数 N）
cdf[k] = Σ n_j (j ≤ k)              // 累积分布
cdfMin = 第一个非零的 cdf
s = round((cdf[r] - cdfMin) / (N - cdfMin) × (L-1))
out(x,y) = s[in(x,y)]               // 查表映射（L=256）`,
  },
  {
    title: 'CLAHE',
    code: `// CLAHE：分块均衡 + 对比度限制 + 双线性插值
for each tile（tileSize×tileSize）:
  hist = 块内直方图
  clip = clipLimit × n / 256        // 对比度限制上限
  超过 clip 的计数裁剪，多余量均匀重分配到 256 级
  由重分配后的直方图求 CDF 映射表
像素输出 = 双线性插值(周围 4 块的映射表)`,
  },
  {
    title: '伽马校正',
    code: `// 伽马校正：幂律变换
out = 255 × (in / 255)^γ
// γ < 1 提亮暗部；γ > 1 压暗高光
// 查表实现：lut[i] = round(255 × (i/255)^γ)`,
  },
  {
    title: '锐化',
    code: `// 拉普拉斯锐化：out = I + k × ∇²I
∇²I = 4×I(x,y) - I(x-1,y) - I(x+1,y) - I(x,y-1) - I(x,y+1)

// 反锐化掩模：out = I + k × (I - blur)
blur = GaussianBlur(I)
out = I + k × (I - blur)            // 减去低频分量，突出高频细节`,
  },
]

// 初始加载默认数据集
loadFromUrl(datasetItems[0].url!)
</script>

<template>
  <AlgorithmPage :meta="meta">
    <!-- ================= 演示 Tab ================= -->
    <template #demo>
      <div class="grid gap-5 xl:grid-cols-[300px_1fr]">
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
              增强方法
            </h3>
            <div class="grid grid-cols-2 gap-1.5">
              <button
                v-for="m in methodOptions"
                :key="m.id"
                type="button"
                class="cursor-pointer rounded-lg border px-1 py-1.5 text-xs font-medium transition-colors"
                :class="
                  method === m.id
                    ? 'border-brand-600 bg-brand-600 text-white'
                    : 'border-stone-200 bg-white text-stone-600 hover:border-brand-300'
                "
                @click="method = m.id"
              >
                {{ m.label }}
              </button>
            </div>

            <!-- 均衡化参数 -->
            <div v-if="method === 'equalize'" class="space-y-2">
              <p class="text-xs text-stone-500">输出模式</p>
              <div class="grid grid-cols-2 gap-1.5">
                <button
                  v-for="em in equalModeOptions"
                  :key="em.id"
                  type="button"
                  class="cursor-pointer rounded-lg border px-1 py-1.5 text-xs font-medium transition-colors"
                  :class="
                    equalMode === em.id
                      ? 'border-brand-600 bg-brand-600 text-white'
                      : 'border-stone-200 bg-white text-stone-600 hover:border-brand-300'
                  "
                  @click="equalMode = em.id"
                >
                  {{ em.label }}
                </button>
              </div>
            </div>

            <!-- CLAHE 参数 -->
            <div v-if="method === 'clahe'" class="space-y-2">
              <div>
                <p class="mb-1 text-xs text-stone-500">分块大小 tileSize</p>
                <div class="grid grid-cols-3 gap-1.5">
                  <button
                    v-for="t in [8, 16, 32]"
                    :key="t"
                    type="button"
                    class="cursor-pointer rounded-lg border px-1 py-1.5 text-xs font-medium transition-colors"
                    :class="
                      tileSize === t
                        ? 'border-brand-600 bg-brand-600 text-white'
                        : 'border-stone-200 bg-white text-stone-600 hover:border-brand-300'
                    "
                    @click="tileSize = t"
                  >
                    {{ t }}×{{ t }}
                  </button>
                </div>
              </div>
              <ParamSlider
                :model-value="clipLimit"
                label="对比度限制 clipLimit"
                :min="1"
                :max="4"
                :step="0.5"
                @update:model-value="clipLimit = $event"
              />
            </div>

            <!-- 伽马参数 -->
            <ParamSlider
              v-if="method === 'gamma'"
              :model-value="gamma"
              label="γ 值"
              :min="0.2"
              :max="3"
              :step="0.05"
              @update:model-value="gamma = $event"
            />

            <!-- 锐化参数 -->
            <div v-if="method === 'sharpen'" class="space-y-2">
              <div class="grid grid-cols-2 gap-1.5">
                <button
                  v-for="sm in sharpenModeOptions"
                  :key="sm.id"
                  type="button"
                  class="cursor-pointer rounded-lg border px-1 py-1.5 text-xs font-medium transition-colors"
                  :class="
                    sharpenMode === sm.id
                      ? 'border-brand-600 bg-brand-600 text-white'
                      : 'border-stone-200 bg-white text-stone-600 hover:border-brand-300'
                  "
                  @click="sharpenMode = sm.id"
                >
                  {{ sm.label }}
                </button>
              </div>
              <ParamSlider
                :model-value="sharpenK"
                label="锐化强度 k"
                :min="0.5"
                :max="3"
                :step="0.1"
                @update:model-value="sharpenK = $event"
              />
            </div>
          </div>
        </div>

        <!-- 右侧显示区 -->
        <div class="space-y-4">
          <div class="card p-4">
            <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
              <p class="text-sm font-medium text-stone-700">
                {{ methodNames[method] }} · 处理前后对比
              </p>
              <span class="text-xs" :class="busy ? 'text-brand-600' : 'text-stone-400'">
                {{ busy ? '计算中…' : '实时更新' }}
              </span>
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
            <div v-else class="grid gap-3 md:grid-cols-2">
              <ImageCanvas :data="srcData" label="原图" />
              <ImageCanvas :data="processed" :label="methodNames[method] + ' 处理后'" />
            </div>
            <p class="mt-2.5 text-xs leading-relaxed text-stone-400">
              切换增强方法与参数会实时重新计算。暗光图建议试伽马校正 γ≈0.45；低对比度/雾霾图建议试均衡化与 CLAHE。
            </p>
          </div>

          <div class="card p-4">
            <h3 class="mb-3 text-xs font-semibold uppercase tracking-wider text-stone-400">
              处理前后直方图联动
            </h3>
            <div class="grid gap-3 md:grid-cols-2">
              <HistogramChart :bins="beforeHist" title="处理前（灰度直方图）" color="#a8a29e" />
              <HistogramChart :bins="afterHist" title="处理后（灰度直方图）" />
            </div>
            <p class="mt-2 text-xs text-stone-400">
              均衡化后直方图分布明显变宽变均匀；伽马校正使直方图整体平移；锐化对直方图影响较小。
            </p>
          </div>
        </div>
      </div>
    </template>

    <!-- ================= 过程 Tab ================= -->
    <template #process>
      <div class="space-y-5">
        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">步骤 1：直方图均衡化</h2>
          <p class="mb-3 text-sm leading-relaxed text-stone-600">
            把灰度级的概率分布做累积，再用累积分布函数（CDF）把原灰度映射到新灰度，使输出直方图尽量均匀、对比度最大化：
          </p>
          <div class="mb-3 overflow-x-auto rounded-lg bg-stone-900 px-4 py-3 font-mono text-sm text-brand-100">
            s_k = (L−1) · Σ_{j=0..k} p(r_j) ， p(r_j) = n_j / N
          </div>
          <p class="mb-2 text-xs text-stone-500">
            以当前图像为例（N = {{ srcData ? srcData.width * srcData.height : '—' }} 像素）：
          </p>
          <table v-if="cdfExample" class="mb-3 w-full max-w-md text-sm">
            <thead>
              <tr class="border-b border-stone-200 text-left text-xs text-stone-400">
                <th class="pb-2 font-medium">灰度 r</th>
                <th class="pb-2 font-medium">像素数 n(r)</th>
                <th class="pb-2 font-medium">映射后 s</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="row in cdfExample"
                :key="row.r"
                class="border-b border-stone-100 last:border-0"
              >
                <td class="py-2 font-mono text-stone-700">{{ row.r }}</td>
                <td class="py-2 font-mono text-stone-600">{{ row.count }}</td>
                <td class="py-2 font-mono font-semibold text-brand-700">{{ row.s }}</td>
              </tr>
            </tbody>
          </table>
          <p class="text-xs leading-relaxed text-stone-400">
            演示页支持灰度输出与彩色输出（HSV 空间仅均衡 V 平面，保持色调不变）。
          </p>
        </div>

        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">步骤 2：CLAHE（限制对比度的自适应均衡化）</h2>
          <p class="mb-3 text-sm leading-relaxed text-stone-600">
            全局均衡化对局部过暗/过亮区域无能为力，还会放大平坦区域的噪声。CLAHE 把图像分成小块分别均衡，并限制每级灰度的放大倍数：
          </p>
          <div class="mb-3 grid gap-3 md:grid-cols-3">
            <div class="rounded-lg bg-stone-50 px-4 py-3">
              <p class="font-mono text-sm text-brand-700">① 分块</p>
              <p class="mt-1 text-xs leading-relaxed text-stone-500">
                tileSize={{ tileSize }}，当前图像分为
                <span class="font-semibold text-stone-700">
                  {{ claheInfo ? claheInfo.x + ' × ' + claheInfo.y : '—' }}
                </span>
                块，每块独立统计直方图
              </p>
            </div>
            <div class="rounded-lg bg-stone-50 px-4 py-3">
              <p class="font-mono text-sm text-brand-700">② 对比度限制</p>
              <p class="mt-1 text-xs leading-relaxed text-stone-500">
                clipLimit={{ clipLimit }}：每级计数上限 = clipLimit×n/256，超出部分裁剪后均匀重分配，抑制噪声放大
              </p>
            </div>
            <div class="rounded-lg bg-stone-50 px-4 py-3">
              <p class="font-mono text-sm text-brand-700">③ 双线性插值</p>
              <p class="mt-1 text-xs leading-relaxed text-stone-500">
                像素用周围 4 块 CDF 映射加权插值，消除块边界伪影
              </p>
            </div>
          </div>
        </div>

        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">步骤 3：伽马校正（幂律变换）</h2>
          <p class="mb-3 text-sm leading-relaxed text-stone-600">
            按幂律调整每个像素的亮度，修正显示器/相机的非线性响应与曝光问题：
          </p>
          <div class="mb-3 overflow-x-auto rounded-lg bg-stone-900 px-4 py-3 font-mono text-sm text-brand-100">
            out = 255 × (in / 255)^γ
          </div>
          <p class="mb-2 text-xs text-stone-500">当前 γ = {{ gamma }} 的对照表：</p>
          <div class="mb-3 flex flex-wrap gap-2">
            <span
              v-for="row in gammaTable"
              :key="row.input"
              class="rounded-lg bg-stone-50 px-3 py-1.5 font-mono text-xs text-stone-700"
            >
              {{ row.input }} → <span class="font-semibold text-brand-700">{{ row.output }}</span>
            </span>
          </div>
          <p class="text-xs leading-relaxed text-stone-400">
            γ &lt; 1 曲线下凹、提亮暗部（暗光图常用 γ≈0.45）；γ &gt; 1 曲线上凸、压暗高光；γ = 1 为恒等变换。
          </p>
        </div>

        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">步骤 4：锐化（拉普拉斯 / 反锐化掩模）</h2>
          <p class="mb-3 text-sm leading-relaxed text-stone-600">
            锐化突出边缘与细节。拉普拉斯算子求二阶导数，在边缘处产生"过冲"从而增强轮廓：
          </p>
          <div class="mb-3 overflow-x-auto rounded-lg bg-stone-900 px-4 py-3 font-mono text-sm text-brand-100">
            ∇²I = 4·I(x,y) − I(x−1,y) − I(x+1,y) − I(x,y−1) − I(x,y+1) &nbsp;&nbsp; out = I + k·∇²I
          </div>
          <p class="mb-2 text-xs text-stone-500">拉普拉斯 4 邻域模板（负权重显示为红色）：</p>
          <KernelMatrix :kernel="laplacianKernel" :size="3" />
          <p class="mb-3 mt-3 text-sm leading-relaxed text-stone-600">
            反锐化掩模思路等价：先高斯模糊得到低频分量，再从原图减去低频、放大高频：
          </p>
          <div class="mb-3 overflow-x-auto rounded-lg bg-stone-900 px-4 py-3 font-mono text-sm text-brand-100">
            blur = Gσ ∗ I &nbsp;&nbsp; out = I + k·(I − blur)
          </div>
          <p class="text-xs leading-relaxed text-stone-400">
            强度 k 越大越锐利，过大时会出现"振铃"伪影并放大噪声。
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
