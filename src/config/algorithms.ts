import type { Component } from 'vue'

/**
 * 平台核心配置：所有模块与算法的单一数据源。
 * 路由、侧边导航、总览矩阵、章节卡片页均由本文件驱动。
 */

export type AlgorithmStatus = 'todo' | 'wip' | 'ready'

export interface AlgorithmMeta {
  /** 唯一 id（路由与配置引用） */
  id: string
  /** 中文名 */
  name: string
  /** 英文名 */
  nameEn: string
  /** 一句话：该算法完成什么功能 */
  summary: string
  /** 详细功能说明 */
  description: string
  /** 标签：传统 / 深度学习 / 可训练 等 */
  tags: string[]
  /** 原理要点（原理 Tab 列表） */
  points: string[]
  /** 计划使用的数据集（数据 Tab） */
  datasets: { name: string; note: string }[]
  /** 展示亮点（过程 Tab / 页面简介） */
  highlights: string[]
  /** 实现状态 */
  status: AlgorithmStatus
  /** 视图组件（懒加载） */
  component: () => Promise<Component>
  /** 涉及的视觉任务（总览矩阵用） */
  tasks?: string[]
  /** 涉及的图像处理方法（总览矩阵用） */
  methods?: string[]
}

export interface SectionMeta {
  id: 'basics' | 'tasks' | 'advanced'
  name: string
  nameEn: string
  intro: string
  algorithms: AlgorithmMeta[]
}

/** 总览矩阵：视觉任务列表 */
export const taskList = [
  { id: 'classification', name: '图像分类' },
  { id: 'segmentation', name: '图像分割' },
  { id: 'detection', name: '目标检测' },
  { id: 'biometrics', name: '生物特征识别' },
  { id: 'face', name: '人脸识别' },
  { id: 'tracking', name: '目标跟踪' },
] as const

/** 总览矩阵：方法列表 */
export const methodList = [
  { id: 'filtering', name: '滤波与平滑' },
  { id: 'enhancement', name: '图像增强' },
  { id: 'convolution', name: '卷积' },
  { id: 'edge', name: '边缘检测' },
  { id: 'feature', name: '特征提取' },
  { id: 'stitching', name: '图像拼接' },
] as const

const img = (path: string) => import(`../views/algorithms/${path}.vue`)

export const sections: SectionMeta[] = [
  {
    id: 'basics',
    name: '基础算法',
    nameEn: 'Fundamentals',
    intro: '图像表示、滤波平滑、增强、卷积、边缘检测、特征提取与图像拼接。传统方法全部在浏览器内手写实现，可交互调参。',
    algorithms: [
      {
        id: 'image-representation',
        name: '图像表示',
        nameEn: 'Image Representation',
        summary: '展示数字图像在灰度、RGB、HSV 空间的表示与转换',
        description:
          '数字图像的基础：灰度图像记录像素强度；RGB 图像用红绿蓝三通道叠加成色；HSV 用色调、饱和度、明度描述颜色，更适合人对颜色的直观理解。本页提供颜色空间切换、三通道分离查看与灰度直方图统计。',
        tags: ['基础概念', '可交互'],
        points: [
          '灰度化：Gray = 0.3R + 0.59G + 0.11B（课件公式）',
          'RGB 与 HSV 的相互转换公式',
          '直方图：统计各强度值像素出现次数',
        ],
        datasets: [
          { name: '预置彩色样例图（风景/建筑/水果）', note: '适合观察三通道差异' },
          { name: '本地上传', note: '任意 JPG/PNG' },
        ],
        highlights: ['通道分离查看', '颜色空间实时切换', '直方图联动'],
        status: 'ready',
        component: () => img('ImageRepresentation'),
        tasks: [],
        methods: [],
      },
      {
        id: 'image-filtering',
        name: '图像滤波与平滑',
        nameEn: 'Image Filtering & Smoothing',
        summary: '均值、高斯、中值、双边滤波的去噪与平滑演示',
        description:
          '滤波是卷积的直接应用。均值滤波取邻域平均，简单但会模糊边缘；高斯滤波按距离加权，平滑更自然；中值滤波取邻域中位数，对椒盐噪声效果显著；双边滤波兼顾空间距离与像素值差异，保边去噪。',
        tags: ['传统', '可交互', '卷积'],
        points: [
          '均值滤波：3×3/5×5 邻域平均',
          '高斯滤波：权重随距离高斯衰减，参数 σ 控制平滑强度',
          '中值滤波：非线性滤波，去除椒盐噪声',
          '双边滤波：空间核 × 值域核，保边平滑',
        ],
        datasets: [
          { name: '预置样例图 + 叠加椒盐/高斯噪声', note: '对比不同滤波去噪效果' },
          { name: '本地上传', note: '任意 JPG/PNG' },
        ],
        highlights: ['噪声类型切换', '核大小与 σ 滑块', '四滤波同屏对比'],
        status: 'ready',
        component: () => img('ImageFiltering'),
        tasks: ['biometrics'],
        methods: ['filtering'],
      },
      {
        id: 'image-enhancement',
        name: '图像增强',
        nameEn: 'Image Enhancement',
        summary: '直方图均衡化、伽马校正与图像锐化',
        description:
          '增强改善图像的视觉效果或突出有用信息。直方图均衡化重新分配灰度级使对比度最大化，CLAHE 在局部块内均衡避免噪声放大；伽马校正按幂律调整亮度；锐化用拉普拉斯算子或反锐化掩模增强边缘细节。',
        tags: ['传统', '可交互'],
        points: [
          '直方图均衡化：累积分布函数映射灰度级',
          'CLAHE：局部块均衡 + 对比度限制',
          '伽马校正：out = in^γ',
          '锐化：原图 + k × 拉普拉斯 / 反锐化掩模',
        ],
        datasets: [
          { name: '预置低对比度/暗光/雾霾样例图', note: '由实拍照片合成退化，增强效果明显' },
          { name: '本地上传', note: '任意 JPG/PNG' },
        ],
        highlights: ['处理前后直方图联动', 'γ 滑块实时预览', '锐化强度调节'],
        status: 'ready',
        component: () => img('ImageEnhancement'),
        tasks: ['biometrics'],
        methods: ['enhancement'],
      },
      {
        id: 'convolution-lab',
        name: '卷积实验室',
        nameEn: 'Convolution Lab',
        summary: '自定义卷积核，实时观察卷积运算效果',
        description:
          '卷积是深度学习和图像处理的核心运算。本页允许手动编辑 3×3/5×5 卷积核，实时预览卷积结果，直观理解"核的数值决定图像变换"这一思想，并提供 Sobel、浮雕、锐化、模糊等预设核。',
        tags: ['传统', '深度学习基础', '可交互'],
        points: [
          '卷积公式：r(i,j) = Σ I(k,l)·f(k,l)（课件 ch2.4）',
          '核求和为 0 时提取差异（边缘），为正数且归一化时做平滑',
          'RGB 图像逐通道卷积后加权求和',
        ],
        datasets: [
          { name: '预置样例图（实拍/渐变）', note: '机场实拍图边缘纹理丰富，适合 Sobel/锐化核' },
          { name: '本地上传', note: '任意 JPG/PNG' },
        ],
        highlights: ['手填卷积核实时预览', '预设核一键载入', '卷积过程动画（滑动窗口）'],
        status: 'ready',
        component: () => img('ConvolutionLab'),
        tasks: ['classification', 'segmentation', 'detection', 'tracking'],
        methods: ['convolution'],
      },
      {
        id: 'edge-detection',
        name: '边缘检测',
        nameEn: 'Edge Detection',
        summary: 'Sobel/Roberts/Laplace 算子与 Canny 四步管线分步演示',
        description:
          '边缘是灰度剧烈变化处，即一阶导数极大值。一阶算子（Roberts/Sobel/Prewitt）用差分模板卷积求梯度；Canny 是经典最优边缘检测器：高斯平滑 → 梯度计算 → 非极大值抑制 → 双阈值滞后连接，本页对其四步管线逐步可视化。',
        tags: ['传统', '分步过程'],
        points: [
          '梯度幅值：|∇I| = sqrt(Ix² + Iy²)，方向 θ = atan2(Iy, Ix)',
          'Sobel 模板纵向 1,2,1 起平滑作用（课件提问）',
          'Canny：高斯去噪 → 梯度 → NMS 细化边缘 → 双阈值 + 8 邻域连接',
        ],
        datasets: [
          { name: '预置样例图（建筑/物品/人脸）', note: '轮廓清晰' },
          { name: '本地上传', note: '任意 JPG/PNG' },
        ],
        highlights: ['算子切换对比', 'Canny 四步分步播放', '双阈值滑块实时调节'],
        status: 'ready',
        component: () => img('EdgeDetection'),
        tasks: ['segmentation'],
        methods: ['edge'],
      },
      {
        id: 'feature-extraction',
        name: '特征提取',
        nameEn: 'Feature Extraction',
        summary: 'LBP、HOG、Harris 角点与 ORB/SIFT 特征点匹配',
        description:
          '手工特征时代的方法：LBP 编码中心像素与邻域的明暗关系（59 种均衡模式）；HOG 统计梯度方向直方图描述轮廓；Harris 检测角点；SIFT 通过 DoG 极值、方向分配、128 维描述子获得尺度旋转不变性，配合 RANSAC 用于图像匹配。',
        tags: ['传统', '特征工程', '分步过程'],
        points: [
          'LBP：3×3 邻域二值编码，均衡模式 58+1 种',
          'HOG：梯度 → cell 方向直方图 → 块归一化',
          'Harris：二阶矩矩阵角点响应 R = detM − k(traceM)²',
          'SIFT 四步：DoG 极值检测 → 方向分配 → 描述子 → 匹配',
        ],
        datasets: [
          { name: '课件同款样例图（人脸/纹理/建筑物）', note: '与 PPT 对照' },
          { name: '预置图像对', note: '特征点匹配演示' },
        ],
        highlights: ['LBP 模式直方图', 'HOG 梯度方向可视化', 'SIFT 分步演示 + 匹配连线'],
        status: 'ready',
        component: () => img('FeatureExtraction'),
        tasks: ['classification', 'biometrics', 'face'],
        methods: ['feature'],
      },
      {
        id: 'image-stitching',
        name: '图像拼接',
        nameEn: 'Image Stitching',
        summary: 'SIFT/ORB 匹配 + RANSAC + 单应变换 + 融合的全景拼接实例',
        description:
          '课件 ch2 实例。流程：提取特征点 → 匹配 → RANSAC 剔除误匹配并估计单应矩阵 H → 图像变换对齐 → 重叠区域融合。本页展示每一步的中间结果，最终输出无缝全景图。',
        tags: ['传统', '综合实例', '分步过程'],
        points: [
          '特征点匹配：描述子最近邻距离',
          'RANSAC：随机采样最小点集拟合 H，内点最多的模型胜出',
          '单应矩阵 H 由匹配点对求解（Ah=0，最小二乘）',
          '融合：重叠区域像素取平均 / 加权',
        ],
        datasets: [
          { name: '预置重叠图像对（校园/街道/室内）', note: '拍摄时相邻两图重叠约 30%' },
          { name: '本地上传两图', note: '需存在重叠区域' },
        ],
        highlights: ['匹配连线（内点/外点分色）', 'RANSAC 剔除过程动画', '全景图结果'],
        status: 'ready',
        component: () => img('ImageStitching'),
        tasks: [],
        methods: ['stitching'],
      },
    ],
  },
  {
    id: 'tasks',
    name: '视觉任务',
    nameEn: 'Vision Tasks',
    intro: '围绕六大视觉任务，每个任务提供传统方法与深度学习两条路线，侧重推理演示，部分模型支持浏览器内训练。',
    algorithms: [
      {
        id: 'image-classification',
        name: '图像分类',
        nameEn: 'Image Classification',
        summary: '词袋模型全流程 + LeNet 浏览器训练 + ResNet 推理与热力图',
        description:
          '传统路线：词袋模型（denseSIFT 特征 → K-Means 构造视觉词典 → 直方图量化 → 线性 SVM 分类），对应课件 ch3.2 与 ch1.6 的 LBP 直方图分类实例。深度学习路线：LeNet-5 在浏览器内用反向传播真实训练 MNIST，ResNet18 推理并可视化类激活热力图（CAM）。',
        tags: ['传统', '深度学习', '可训练', '分步过程'],
        points: [
          '词袋模型四步：denseSIFT 特征 → K-Means 词典 → 直方图量化 → 线性 SVM',
          'LeNet-5：卷积 5×5 ×2 + 平均池化 ×2 + 全连接 ×3，Adam 训练',
          'ResNet 残差连接：学习残差而非直接映射，解决深层网络退化',
          '类激活热力图 CAM：把 FC 权重搬回特征图，定位分类依据区域',
        ],
        datasets: [
          { name: '纹理样例集（6 类 × 12 张）', note: '程序生成：竖纹/横纹/棋盘/圆点/斜纹/砖纹，词袋模型演示' },
          { name: 'MNIST 子集（1000 训练 + 500 测试）', note: 'LeNet-5 浏览器内训练与手写板识别' },
          { name: 'ImageNet 风格样例照片（6 张）', note: '棕熊/老虎/拉布拉多/卡车/豹/狮子，ResNet18 推理 + CAM' },
        ],
        highlights: ['词典视觉单词可视化', '手写板实时识别', '训练损失/准确率曲线', 'CAM 热力图'],
        status: 'ready',
        component: () => img('ImageClassification'),
        tasks: ['classification'],
        methods: ['classification'],
      },
      {
        id: 'image-segmentation',
        name: '图像分割',
        nameEn: 'Image Segmentation',
        summary: 'K-Means 颜色聚类 + 阈值分割（Otsu）+ 区域生长',
        description:
          '三个经典无监督分割方法，对应课件 ch3.2：K-Means 按颜色把像素聚类成 K 个区域（kmeans++ 初始化 + 迭代收敛）；阈值分割基于灰度直方图，Otsu 自动求最优阈值，也可手动拖动阈值线实时观察二值化效果；区域生长从交互式种子点出发，按颜色相似性准则把连通像素逐步合并成目标区域。',
        tags: ['传统', '可交互', '动画演示'],
        points: [
          'K-Means：kmeans++ 初始化 → 分配像素 → 更新簇中心，SSE 单调下降至收敛',
          'Otsu：最大化类间方差 σ²=w₀w₁(μ₀−μ₁)²，自动找到双峰直方图的分割点',
          '区域生长：种子点 + 相似性准则（RGB 距离容差）+ 8 邻域 BFS 连通扩张',
        ],
        datasets: [
          { name: '婴儿图（1762×1184）', note: '课件同款 K-Means 颜色聚类演示' },
          { name: '几何形状图（520×520）', note: '双峰灰度直方图，阈值分割与区域生长演示' },
        ],
        highlights: ['K 值滑块实时分割', '直方图叠加阈值线', '区域生长扩散动画'],
        status: 'ready',
        component: () => img('ImageSegmentation'),
        tasks: ['segmentation'],
        methods: ['segmentation'],
      },
      {
        id: 'object-detection',
        name: '目标检测',
        nameEn: 'Object Detection',
        summary: 'IoU/NMS 概念工具 + Viola-Jones + YOLOv8n 实时检测',
        description:
          '基础概念：边界框、锚框、IoU、NMS（课件 ch5.1）做成交互计算工具。传统路线：Viola-Jones 级联人脸检测（Haar + 积分图 + AdaBoost），浏览器摄像头实时运行。深度学习路线：YOLOv8n 推理，附 R-CNN → Faster R-CNN → Mask R-CNN 演进讲解。',
        tags: ['传统', '深度学习', '实时', '可交互'],
        points: [
          'IoU = 交集 / 并集，衡量框重合度',
          'NMS：按得分排序，抑制 IoU 超阈值的重复框',
          'Viola-Jones：Haar 特征 + 积分图加速 + AdaBoost 级联',
          'YOLO：一次前向回归全部框与类别，单阶段实时检测',
        ],
        datasets: [
          { name: 'COCO 示例图', note: 'YOLOv8n 推理' },
          { name: '摄像头实时', note: 'Viola-Jones / YOLO 实时检测' },
        ],
        highlights: ['IoU 计算器', 'NMS 过程动画', '摄像头实时检测'],
        status: 'todo',
        component: () => img('ObjectDetection'),
        tasks: ['detection'],
        methods: [],
      },
      {
        id: 'fingerprint-recognition',
        name: '指纹识别',
        nameEn: 'Fingerprint Recognition',
        summary: '指纹增强 → 方向场 → 二值化细化 → 细节点提取与匹配',
        description:
          '生物特征识别中市场占比最高的技术（课件 ch6.3）。全管线可视化：Gabor 滤波增强脊线 → 方向场估计 → 二值化与细化 → 细节点（端点/分叉点）提取 → 细节点匹配。展示每一步的中间图像。',
        tags: ['传统', '生物特征', '分步过程'],
        points: [
          'Gabor 滤波：沿脊线方向增强，垂直方向抑制',
          '方向场：局部脊线走向的平滑估计',
          '细节点：脊线端点和分叉点（二级特征）',
          '匹配：细节点集对齐后的几何匹配',
        ],
        datasets: [
          { name: 'FVC 公开指纹库示例', note: '标准测试指纹' },
          { name: '合成指纹图', note: '清晰可控，适合管线演示' },
        ],
        highlights: ['全管线分步播放', '方向场覆盖显示', '细节点标记'],
        status: 'todo',
        component: () => img('FingerprintRecognition'),
        tasks: ['biometrics'],
        methods: [],
      },
      {
        id: 'face-recognition',
        name: '人脸识别',
        nameEn: 'Face Recognition',
        summary: 'Eigenfaces/LBP 传统识别 + 摄像头注册建库实时识别',
        description:
          '实用模块：用笔记本摄像头采集数人照片注册建库，浏览器内实时检测人脸并识别身份、显示相似度。传统路线对照：Eigenfaces（PCA 特征脸可视化）与 LBP 直方图识别（课件 ch6.5）。附 FaceNet 三元组损失与 ArcFace 角度间隔原理动画。',
        tags: ['传统', '深度学习', '摄像头', '实用模块'],
        points: [
          'Eigenfaces：PCA 降维后最近邻分类，特征脸可视化',
          'LBP 分块直方图 + 卡方距离',
          'FaceNet：128 维嵌入 + Triplet Loss 度量学习',
          'ArcFace：归一化超球面 + 角度间隔 m',
        ],
        datasets: [
          { name: '摄像头自采小库（3~10 人）', note: '注册-识别全流程' },
          { name: 'ORL 人脸库', note: '40 人，Eigenfaces 演示' },
        ],
        highlights: ['现场注册现场识别', '相似度实时显示', '特征脸可视化'],
        status: 'todo',
        component: () => img('FaceRecognition'),
        tasks: ['face'],
        methods: [],
      },
      {
        id: 'object-tracking',
        name: '目标跟踪',
        nameEn: 'Object Tracking',
        summary: '光流与 KCF 实时跟踪 + SiamFC/SORT/DeepSORT 原理演示',
        description:
          '传统路线：Lucas-Kanade 稀疏光流（特征点箭头实时可视化）、KCF 相关滤波跟踪，鼠标框选目标实时跟踪。深度学习路线：SiamFC 互相关响应图原理演示；多目标跟踪 SORT → DeepSORT → ByteTrack 演进对比动画。',
        tags: ['传统', '深度学习', '实时', '分步过程'],
        points: [
          '光流：像素在相邻帧间的位移矢量场',
          '相关滤波：寻找响应图最大值位置即目标位置',
          'SiamFC：模板与搜索区互相关，响应峰值定位',
          'SORT/DeepSORT/ByteTrack：运动 + 外观关联的 ID 分配策略',
        ],
        datasets: [
          { name: 'OTB 小序列片段', note: '经典跟踪视频' },
          { name: '摄像头实时', note: 'KCF / 光流跟踪' },
        ],
        highlights: ['框选目标实时跟踪', '光流箭头可视化', '三种 MOT 算法对比动画'],
        status: 'todo',
        component: () => img('ObjectTracking'),
        tasks: ['tracking'],
        methods: [],
      },
    ],
  },
  {
    id: 'advanced',
    name: '提升与前沿',
    nameEn: 'Advanced',
    intro: '较新研究内容与经典算法改进，汇报第三部分"自我提升"。',
    algorithms: [],
  },
]

/** 所有算法的扁平映射（路由与详情页使用） */
export const algorithmMap: Record<string, AlgorithmMeta> = Object.fromEntries(
  sections.flatMap((s) => s.algorithms.map((a) => [a.id, a])),
)

/** 通过 id 获取算法元数据 */
export function getAlgorithm(id: string): AlgorithmMeta | undefined {
  return algorithmMap[id]
}
