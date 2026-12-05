<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import AlgorithmPage from '@/components/AlgorithmPage.vue'
import DataSetPicker, { type DataSetItem } from '@/components/DataSetPicker.vue'
import ImageUploader from '@/components/ImageUploader.vue'
import ParamSlider from '@/components/ParamSlider.vue'
import ImageCanvas from '@/components/ImageCanvas.vue'
import KernelMatrix from '@/components/KernelMatrix.vue'
import { getAlgorithm } from '@/config/algorithms'
import {
  loadImage,
  imageToImageData,
  cloneImageData,
  addSaltPepperNoise,
  addGaussianNoise,
  meanFilter,
  gaussianFilter,
  medianFilter,
  bilateralFilter,
  makeGaussianKernel1D,
} from '@/lib/image'

const meta = getAlgorithm('image-filtering')!

const BASE = import.meta.env.BASE_URL + 'datasets/'

const datasetItems: DataSetItem[] = [
  { id: 'airport', name: '候机大厅（实拍）', url: BASE + 'scene_airport.png', note: '细节丰富', builtin: true },
  { id: 'rainbow', name: '彩虹色带', url: BASE + 'gen_rainbow.png', note: '平滑区域', builtin: true },
  { id: 'hsv', name: 'HSV 渐变', url: BASE + 'gen_hsv_gradient.png', note: '渐变平滑', builtin: true },
  { id: 'rgb', name: 'RGB 渐变', url: BASE + 'gen_rgb_gradient.png', note: '三通道渐变', builtin: true },
]

const selected = ref('airport')
const loading = ref(false)
const errorMsg = ref('')
const srcData = ref<ImageData | null>(null)

// ---------- 噪声参数 ----------
type NoiseType = 'none' | 'saltPepper' | 'gaussian'
const noiseOptions: { id: NoiseType; label: string }[] = [
  { id: 'none', label: '无噪声' },
  { id: 'saltPepper', label: '椒盐噪声' },
  { id: 'gaussian', label: '高斯噪声' },
]
const noiseType = ref<NoiseType>('saltPepper')
/** 椒盐：密度 %（1-30）；高斯：σ（5-60） */
const noiseStrength = ref(5)
/** 点击"重新生成噪声"自增，重新采样随机噪声 */
const noiseSeed = ref(0)

// ---------- 滤波参数 ----------
type FilterId = 'mean' | 'gaussian' | 'median' | 'bilateral'
const filterOptions: { id: FilterId; label: string }[] = [
  { id: 'mean', label: '均值' },
  { id: 'gaussian', label: '高斯' },
  { id: 'median', label: '中值' },
  { id: 'bilateral', label: '双边' },
]
const filterNames: Record<FilterId, string> = {
  mean: '均值滤波',
  gaussian: '高斯滤波',
  median: '中值滤波',
  bilateral: '双边滤波',
}
const activeFilter = ref<FilterId>('median')
const kSize = ref(3)
const sigmaSpace = ref(1.2)
const sigmaRange = ref(50)

const viewMode = ref<'flow' | 'compare'>('flow')
const busy = ref(false)

interface ProcessResult {
  noisy: ImageData
  mean: ImageData
  gaussian: ImageData
  median: ImageData
  bilateral: ImageData
}

const result = ref<ProcessResult | null>(null)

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

// ---------- 噪声 + 滤波处理（防抖，避免拖滑块时频繁重算卡顿） ----------
let timer: number | undefined

function schedule() {
  window.clearTimeout(timer)
  busy.value = true
  timer = window.setTimeout(() => {
    const src = srcData.value
    if (src) {
      const noisy =
        noiseType.value === 'saltPepper'
          ? addSaltPepperNoise(src, noiseStrength.value / 100)
          : noiseType.value === 'gaussian'
            ? addGaussianNoise(src, noiseStrength.value)
            : cloneImageData(src)
      result.value = {
        noisy,
        mean: meanFilter(noisy, kSize.value),
        gaussian: gaussianFilter(noisy, kSize.value, sigmaSpace.value),
        median: medianFilter(noisy, kSize.value),
        bilateral: bilateralFilter(noisy, kSize.value, sigmaSpace.value, sigmaRange.value),
      }
    }
    busy.value = false
  }, 80)
}

watch([srcData, noiseType, noiseStrength, noiseSeed, kSize, sigmaSpace, sigmaRange], schedule)

// 切换噪声类型时重置强度为默认值
watch(noiseType, (t) => {
  noiseStrength.value = t === 'gaussian' ? 25 : 5
})

const strengthCfg = computed(() =>
  noiseType.value === 'gaussian'
    ? { label: '噪声强度 σ', min: 5, max: 60, step: 1, unit: '' }
    : { label: '噪声密度', min: 1, max: 30, step: 1, unit: '%' },
)

const currentFilterData = computed(() => (result.value ? result.value[activeFilter.value] : null))

// ---------- 过程 Tab：核矩阵展示 ----------
const meanKernel = computed(() => {
  const n = kSize.value * kSize.value
  return new Array<number>(n).fill(1 / n)
})

const gauss1d = computed(() => makeGaussianKernel1D(sigmaSpace.value, kSize.value))

const gauss1dText = computed(() =>
  gauss1d.value.map((v) => v.toFixed(3)).join('  '),
)

const gauss2d = computed(() => {
  const k = gauss1d.value
  const n = k.length
  const out: number[] = []
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) out.push(k[y] * k[x])
  }
  return out
})

// ---------- 数据与代码 Tab：核心实现 ----------
const codeSnippets = [
  {
    title: '均值滤波',
    code: `// 均值滤波：k×k 邻域平均
function meanFilter(src, kSize) {
  const n = kSize * kSize
  const kernel = new Array(n).fill(1 / n) // 所有权重 = 1/k²
  return convolve(src, kernel, kSize)     // 通用二维卷积
}`,
  },
  {
    title: '高斯滤波',
    code: `// 高斯滤波：可分离卷积（先水平、后垂直），计算量 k² → 2k
function gaussianFilter(src, kSize, sigma) {
  const k = makeGaussianKernel1D(sigma, kSize) // G(x) ∝ e^(-x²/2σ²)，归一化
  const tmp = convolve1D(src, k, 'h')          // 水平方向一维卷积
  return convolve1D(tmp, k, 'v')               // 垂直方向一维卷积
}`,
  },
  {
    title: '中值滤波',
    code: `// 中值滤波：邻域直方图取中位数（非线性）
for (let y = 0; y < h; y++)
  for (let x = 0; x < w; x++)
    for (let c = 0; c < 3; c++) {
      hist.fill(0)                    // 256 级直方图清零
      for (let ky = 0; ky < kSize; ky++)
        for (let kx = 0; kx < kSize; kx++)
          hist[pixel(x+kx-half, y+ky-half, c)]++
      out(x, y, c) = median(hist)     // 累加计数过半即为中位数
    }`,
  },
  {
    title: '双边滤波',
    code: `// 双边滤波：权重 = 空间高斯 × 值域高斯
w(p, q) = G_σs(‖p-q‖) · G_σr(|I_p - I_q|)
BF[I]p = Σ w(p,q)·I_q / Σ w(p,q)

// 值域权重查表加速：rangeLut[d] = e^(-d²/(2σr²))，d ∈ 0..255
const w = ws * rangeLut[Math.abs(neighbor - center)]
sum += w
acc += w * neighbor`,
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
              噪声设置
            </h3>
            <div class="grid grid-cols-3 gap-1.5">
              <button
                v-for="n in noiseOptions"
                :key="n.id"
                type="button"
                class="cursor-pointer rounded-lg border px-1 py-1.5 text-xs font-medium transition-colors"
                :class="
                  noiseType === n.id
                    ? 'border-brand-600 bg-brand-600 text-white'
                    : 'border-stone-200 bg-white text-stone-600 hover:border-brand-300'
                "
                @click="noiseType = n.id"
              >
                {{ n.label }}
              </button>
            </div>
            <ParamSlider
              v-if="noiseType !== 'none'"
              :model-value="noiseStrength"
              :label="strengthCfg.label"
              :min="strengthCfg.min"
              :max="strengthCfg.max"
              :step="strengthCfg.step"
              :unit="strengthCfg.unit"
              @update:model-value="noiseStrength = $event"
            />
            <button
              type="button"
              class="w-full cursor-pointer rounded-lg border border-stone-200 bg-white px-2 py-1.5 text-xs font-medium text-stone-600 transition-colors hover:border-brand-300 disabled:cursor-not-allowed disabled:opacity-40"
              :disabled="noiseType === 'none'"
              @click="noiseSeed++"
            >
              重新生成噪声
            </button>
            <p class="text-[11px] leading-relaxed text-stone-400">
              椒盐噪声适合对比中值滤波；高斯噪声适合对比均值 / 高斯 / 双边滤波
            </p>
          </div>

          <div class="card space-y-3 p-4">
            <h3 class="text-xs font-semibold uppercase tracking-wider text-stone-400">
              滤波参数
            </h3>
            <div class="grid grid-cols-4 gap-1.5">
              <button
                v-for="f in filterOptions"
                :key="f.id"
                type="button"
                class="cursor-pointer rounded-lg border px-1 py-1.5 text-xs font-medium transition-colors"
                :class="
                  activeFilter === f.id
                    ? 'border-brand-600 bg-brand-600 text-white'
                    : 'border-stone-200 bg-white text-stone-600 hover:border-brand-300'
                "
                @click="activeFilter = f.id"
              >
                {{ f.label }}
              </button>
            </div>
            <div>
              <p class="mb-1 text-xs text-stone-500">核大小 k</p>
              <div class="grid grid-cols-4 gap-1.5">
                <button
                  v-for="k in [3, 5, 7, 9]"
                  :key="k"
                  type="button"
                  class="cursor-pointer rounded-lg border px-1 py-1.5 text-xs font-medium transition-colors"
                  :class="
                    kSize === k
                      ? 'border-brand-600 bg-brand-600 text-white'
                      : 'border-stone-200 bg-white text-stone-600 hover:border-brand-300'
                  "
                  @click="kSize = k"
                >
                  {{ k }}×{{ k }}
                </button>
              </div>
            </div>
            <ParamSlider
              v-if="activeFilter === 'gaussian' || activeFilter === 'bilateral'"
              :model-value="sigmaSpace"
              label="σ（空间距离）"
              :min="0.5"
              :max="3"
              :step="0.1"
              @update:model-value="sigmaSpace = $event"
            />
            <ParamSlider
              v-if="activeFilter === 'bilateral'"
              :model-value="sigmaRange"
              label="σᵣ（像素值差）"
              :min="10"
              :max="120"
              :step="5"
              @update:model-value="sigmaRange = $event"
            />
            <p class="text-[11px] leading-relaxed text-stone-400">
              核大小与 σ 对四种滤波器同时生效，便于公平对比
            </p>
          </div>
        </div>

        <!-- 右侧显示区 -->
        <div class="space-y-4">
          <div class="card p-4">
            <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div class="flex gap-1.5">
                <button
                  type="button"
                  class="cursor-pointer rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors"
                  :class="
                    viewMode === 'flow'
                      ? 'border-brand-600 bg-brand-600 text-white'
                      : 'border-stone-200 bg-white text-stone-600 hover:border-brand-300'
                  "
                  @click="viewMode = 'flow'"
                >
                  处理流程
                </button>
                <button
                  type="button"
                  class="cursor-pointer rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors"
                  :class="
                    viewMode === 'compare'
                      ? 'border-brand-600 bg-brand-600 text-white'
                      : 'border-stone-200 bg-white text-stone-600 hover:border-brand-300'
                  "
                  @click="viewMode = 'compare'"
                >
                  四滤波器对比
                </button>
              </div>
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

            <template v-else-if="viewMode === 'flow'">
              <div class="grid gap-3 md:grid-cols-3">
                <ImageCanvas :data="srcData" label="原图" />
                <ImageCanvas
                  :data="result?.noisy ?? null"
                  :label="noiseType === 'none' ? '（未加噪声）' : '加噪后'"
                />
                <ImageCanvas :data="currentFilterData" :label="filterNames[activeFilter]" />
              </div>
            </template>

            <template v-else>
              <div class="grid gap-3 sm:grid-cols-2">
                <ImageCanvas :data="result?.mean ?? null" label="均值滤波（邻域平均）" />
                <ImageCanvas :data="result?.gaussian ?? null" label="高斯滤波（距离加权）" />
                <ImageCanvas :data="result?.median ?? null" label="中值滤波（取中位数）" />
                <ImageCanvas :data="result?.bilateral ?? null" label="双边滤波（保边去噪）" />
              </div>
            </template>

            <p class="mt-2.5 text-xs leading-relaxed text-stone-400">
              滤波在"加噪后"的图像上进行。切换噪声类型 / 强度、核大小与 σ 会实时重新计算。
            </p>
          </div>
        </div>
      </div>
    </template>

    <!-- ================= 过程 Tab ================= -->
    <template #process>
      <div class="space-y-5">
        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">步骤 1：叠加噪声（滤波要解决的问题）</h2>
          <div class="mb-3 grid gap-3 md:grid-cols-2">
            <div class="rounded-lg bg-stone-50 px-4 py-3">
              <p class="font-mono text-sm text-brand-700">椒盐噪声（脉冲噪声）</p>
              <p class="mt-1 text-xs leading-relaxed text-stone-500">
                以概率 p 随机将像素置为 0（纯黑）或 255（纯白），模拟传感器坏点与传输丢包。
                演示页中密度 p 可在 1%~30% 调节。
              </p>
            </div>
            <div class="rounded-lg bg-stone-50 px-4 py-3">
              <p class="font-mono text-sm text-brand-700">高斯噪声</p>
              <p class="mt-1 text-xs leading-relaxed text-stone-500">
                每个像素叠加均值 0、标准差 σ 的正态随机数，概率密度 p(z) = (1/√(2π)σ) · e^(−(z−μ)²/(2σ²))。
              </p>
            </div>
          </div>
          <p class="text-sm leading-relaxed text-stone-600">
            去噪是图像滤波最典型的应用：噪声使像素值偏离真实值，滤波利用邻域像素的相关性估计真实值。
          </p>
        </div>

        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">步骤 2：均值滤波（线性）</h2>
          <p class="mb-3 text-sm leading-relaxed text-stone-600">
            用 k×k 邻域内所有像素的平均值替换中心像素：
          </p>
          <div class="mb-3 overflow-x-auto rounded-lg bg-stone-900 px-4 py-3 font-mono text-sm text-brand-100">
            g(x,y) = (1/k²) · Σ Σ f(x+m, y+n)
          </div>
          <p class="mb-2 text-xs text-stone-500">
            当前核（k={{ kSize }}，每个权重均为 1/k²）：
          </p>
          <KernelMatrix :kernel="meanKernel" :size="kSize" />
          <p class="mt-3 text-xs leading-relaxed text-stone-400">
            优点：实现简单、计算快；缺点：边缘与细节同样被平均掉，k 越大越模糊，且对椒盐噪声只削弱不消除。
          </p>
        </div>

        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">步骤 3：高斯滤波（线性）</h2>
          <p class="mb-3 text-sm leading-relaxed text-stone-600">
            权重随与中心的距离按高斯函数衰减，距离越近贡献越大，平滑更自然：
          </p>
          <div class="mb-3 overflow-x-auto rounded-lg bg-stone-900 px-4 py-3 font-mono text-sm text-brand-100">
            G(x) = (1/√(2π)σ) · e^(−x²/(2σ²))
          </div>
          <p class="mb-2 text-xs text-stone-500">
            一维核（σ={{ sigmaSpace }}，已归一化）：
            <span class="font-mono text-brand-700">{{ gauss1dText }}</span>
          </p>
          <p class="mb-2 text-xs text-stone-500">
            二维核 = 一维核的外积（可分离：先水平后垂直卷积，计算量从 k² 降为 2k）：
          </p>
          <KernelMatrix :kernel="gauss2d" :size="kSize" :digits="3" />
          <p class="mt-3 text-xs leading-relaxed text-stone-400">
            σ 越大权重越分散、图像越模糊；σ 越小越接近原图。
          </p>
        </div>

        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">步骤 4：中值滤波（非线性）</h2>
          <p class="mb-3 text-sm leading-relaxed text-stone-600">
            将 k×k 邻域像素值排序，取中间位置的值作为输出。椒盐噪声的 0/255
            是极端值，排序后必然落在两端，因此被完全剔除。
          </p>
          <div class="mb-3 overflow-x-auto rounded-lg bg-stone-900 px-4 py-3 font-mono text-sm text-brand-100">
            g(x,y) = median{ f(x+m, y+n) | m,n ∈ 邻域 }
          </div>
          <p class="text-xs leading-relaxed text-stone-400">
            特点：非线性（不能写成卷积核）；对椒盐噪声效果显著，但对高斯噪声的去噪能力弱于均值滤波；窗口过大同样会损失细节。
          </p>
        </div>

        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">步骤 5：双边滤波（保边去噪）</h2>
          <p class="mb-3 text-sm leading-relaxed text-stone-600">
            在空间高斯的基础上再乘一个值域核：邻域像素值与中心越接近、权重越大，从而在平滑同质区域的同时保留边缘：
          </p>
          <div class="mb-3 overflow-x-auto rounded-lg bg-stone-900 px-4 py-3 font-mono text-sm text-brand-100">
            BF[I]ₚ = (1/Wₚ) · Σ Gσs(‖p−q‖) · Gσr(|Iₚ−Iq|) · Iq
          </div>
          <div class="mb-3 grid gap-3 md:grid-cols-2">
            <div class="rounded-lg bg-stone-50 px-4 py-3">
              <p class="font-mono text-sm text-brand-700">Gσs(‖p−q‖) 空间核</p>
              <p class="mt-1 text-xs leading-relaxed text-stone-500">
                随空间距离衰减（与普通高斯相同），σ 控制邻域范围
              </p>
            </div>
            <div class="rounded-lg bg-stone-50 px-4 py-3">
              <p class="font-mono text-sm text-brand-700">Gσr(|Iₚ−Iq|) 值域核</p>
              <p class="mt-1 text-xs leading-relaxed text-stone-500">
                随像素值差异衰减：跨边缘的邻域像素权重趋近 0，边缘得以保留
              </p>
            </div>
          </div>
          <p class="text-xs leading-relaxed text-stone-400">
            在演示页拖动 σᵣ（像素值差）观察：σᵣ 越大值域核越宽松，结果越接近普通高斯滤波。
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
