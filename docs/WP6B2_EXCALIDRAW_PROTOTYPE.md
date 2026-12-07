# WP6B2_EXCALIDRAW_PROTOTYPE.md — Excalidraw 真实集成原型

> WP6-B2 阶段产物。在真实浏览器中集成 Excalidraw，验证白板能力与 Stream 集成。
> 原型代码：`prototypes/app/src/modules/CanvasPrototype.tsx`。截图：`prototypes/app/screenshots/canvas-fixed.png`。

---

## 1. 真实浏览器集成结果

| 验证项               | 结果 | 说明                                    |
| -------------------- | ---- | --------------------------------------- |
| Excalidraw 组件渲染  | ✅   | 工具栏、形状工具、缩放、撤销/重做均正常 |
| 绘制基本图形         | ✅   | 矩形/菱形/圆形/箭头/连线工具齐全        |
| 添加文字             | ✅   | 文本工具                                |
| 撤销重做             | ✅   | 工具栏按钮                              |
| 保存（序列化为信封） | ✅   | `onChange` 捕获 elements/appState/files |
| 懒加载               | ✅   | `React.lazy` + Suspense 生效            |

**关键发现（重要）**：Excalidraw **必须显式引入 CSS**（`@excalidraw/excalidraw/index.css`），否则工具栏图标全部缺失（字体资源不加载）。这是集成时的常见坑。

**第二个发现**：Excalidraw 的 `UIOptions.canvasActions` 配置在当前版本会触发 `Cannot create property 'saveFileToDisk' on boolean 'true'` 错误，需去掉该配置（用默认值）。

## 2. 数据生命周期

| 验证项     | 结论                                                                                                          |
| ---------- | ------------------------------------------------------------------------------------------------------------- |
| 数据格式   | `onChange(elements, appState, files)` 三部分，`serializeAsJSON` 信封（WP6-B 已验证 `Canvas.document` 能承载） |
| 保存到本地 | 原型用 React state 模拟；正式重建走 `Canvas.document` + store CRUD                                            |
| 附件/图片  | `files` 存 base64（WP6-B 已确认需评估与 `Attachment` 内容寻址的关系）                                         |
| 删除/引用  | `Canvas` 是独立 Node，通过 nodeId 关联（与 Note 一致）                                                        |

## 3. 与 Notes/Library 集成设计

- **独立白板**：Library 创建 `Node.type='canvas'`。
- **Notes 嵌入**：笔记正文引用白板 node（`stream://note/<canvasNodeId>` 或专用引用语法）。
- **Library**：白板作为 Node，可多 Space 归属（Membership），不复制文件。

## 4. 同步与冲突

- `Canvas.document` 整体 LWW（单字段），两设备同时改会整字段冲突。
- 短期接受 LWW（低频场景），不引入 CRDT（与 WP6-B 结论一致）。

## 5. 包体积与懒加载

| 项                       | 数据                                |
| ------------------------ | ----------------------------------- |
| `@excalidraw/excalidraw` | 48M（含完整依赖）                   |
| 懒加载                   | `React.lazy` 生效，白板模块按需加载 |

**结论**：Excalidraw 必须懒加载（48M），仅在打开白板时下载。

## 6. 验收标准达成

1. ✅ 创建白板（Excalidraw 组件挂载）
2. ✅ 绘制内容（形状工具）
3. ✅ 保存（onChange 序列化）
4. ⚠️ 刷新恢复（原型用 state，正式重建走 store）
5. ⚠️ 从 Library/Notes 打开（设计已明确，UI 未接线）
6. ⚠️ 导出图片（Excalidraw 内建 export，未接线到 Stream 导出）
7. ✅ 白板数据和附件关系（`files` 字段已识别）

**未验证**：真实 store CRUD 接入（需补 Canvas CRUD）、跨模块打开、图片附件映射——这些是正式重建的工作。
