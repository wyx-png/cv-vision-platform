# 计算机视觉算法可视化平台

围绕计算机视觉课程内容搭建的交互式算法可视化平台：传统图像处理与深度学习两条路线并行，每个算法均可交互操作、查看处理过程、选择对应数据集。

纯静态站点，无后端，可离线运行，由 GitHub Actions 自动部署到 GitHub Pages。

## 技术栈

- Vue 3 + TypeScript + Vite
- Vue Router（Hash 模式，适配 GitHub Pages）
- Tailwind CSS 3
- 推理引擎（后续接入）：自写 JS/Canvas、OpenCV.js、ONNX Runtime Web、TensorFlow.js、MediaPipe

## 目录结构

```
src/
├── config/algorithms.ts      # 核心配置：所有模块与算法的单一数据源
├── router/index.ts           # Hash 路由（由配置驱动）
├── layouts/MainLayout.vue    # 侧边导航 + 顶栏 + 内容区布局
├── components/
│   ├── AlgorithmPage.vue     # 统一算法页模板（原理/演示/过程/数据与代码）
│   ├── AlgorithmStub.vue     # 算法页占位（待实现时使用）
│   ├── SideNav.vue           # 左侧章节导航
│   ├── BreadcrumbBar.vue     # 面包屑
│   ├── ParamSlider.vue       # 参数滑块
│   ├── ImageUploader.vue     # 图片上传（点击/拖拽）
│   └── DataSetPicker.vue     # 数据集选择器
└── views/
    ├── HomeView.vue          # 总览：章节入口 + 任务×方法矩阵 + 模块速览
    ├── SectionView.vue       # 章节卡片页
    ├── AlgorithmView.vue     # 算法详情页动态路由
    └── algorithms/           # 每个算法一个视图文件
```

## 模块清单

- **基础算法（7）**：图像表示、图像滤波与平滑、图像增强、卷积实验室、边缘检测、特征提取、图像拼接
- **视觉任务（6）**：图像分类、图像分割、目标检测、指纹识别、人脸识别、目标跟踪
- **提升与前沿**：规划中（SAM、风格迁移、Grad-CAM、NeRF/3DGS）

## 本地开发

```bash
npm install
npm run dev      # 开发服务器
npm run build    # 类型检查 + 构建
npm run preview  # 预览构建产物
```

## 部署到 GitHub Pages

1. 在 GitHub 新建仓库并推送本目录：

```bash
git remote add origin <你的仓库地址>
git push -u origin main
```

2. 仓库 Settings → Pages → Source 选择 **GitHub Actions**。
3. 之后每次 push 到 main，`.github/workflows/deploy.yml` 自动构建并部署。
4. 访问 `https://<用户名>.github.io/<仓库名>/`。
