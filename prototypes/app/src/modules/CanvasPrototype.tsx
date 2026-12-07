import { useState, useCallback, Suspense, lazy } from 'react';
// Excalidraw 需要显式引入其样式（图标字体等）
import '@excalidraw/excalidraw/index.css';

// Excalidraw 体积大，懒加载（这同时验证了懒加载方案）
const Excalidraw = lazy(() =>
  import('@excalidraw/excalidraw').then((m) => ({ default: m.Excalidraw })),
);

type ExcalidrawElement = any;
type AppState = any;
type BinaryFiles = any;

export function CanvasPrototype() {
  const [elements, setElements] = useState<ExcalidrawElement[]>([]);
  const [appState, setAppState] = useState<AppState>({});
  const [files, setFiles] = useState<BinaryFiles>({});
  const [saved, setSaved] = useState(false);
  const [serialized, setSerialized] = useState('');

  const onChange = useCallback(
    (els: readonly ExcalidrawElement[], state: AppState, f: BinaryFiles) => {
      setElements([...els]);
      setAppState(state);
      setFiles(f);
      setSaved(false);
    },
    [],
  );

  const save = useCallback(() => {
    // 模拟 serializeAsJSON 信封，存进 Canvas.document
    const envelope = {
      type: 'excalidraw',
      version: 2,
      source: 'stream',
      elements,
      appState,
      files,
    };
    setSerialized(JSON.stringify(envelope));
    setSaved(true);
  }, [elements, appState, files]);

  return (
    <div>
      <section className="proto-section">
        <h2>Canvas 白板原型（Excalidraw 集成）</h2>
        <p className="proto-hint">
          真实 Excalidraw 组件（懒加载）。绘制图形 → 保存 → 序列化为 serializeAsJSON 信封（存进
          Canvas.document）。
        </p>
        <div className="proto-row">
          <button className="proto-btn" onClick={save}>
            保存（序列化为信封）
          </button>
          {saved && <span className="proto-ok">✅ 已保存（{elements.length} 个元素）</span>}
        </div>
      </section>

      <section className="proto-section" style={{ height: 500 }}>
        <Suspense fallback={<div className="proto-hint">加载 Excalidraw…</div>}>
          <Excalidraw
            onChange={onChange}
            initialData={{ elements: [], appState: {}, scrollToContent: true }}
          />
        </Suspense>
      </section>

      {serialized && (
        <section className="proto-section">
          <h2>序列化结果（Canvas.document 内容预览）</h2>
          <p className="proto-hint">这是存入 Canvas.document（json 类型）的信封格式。</p>
          <pre className="proto-pre">
            {serialized.slice(0, 500)}
            {serialized.length > 500 ? '\n…（截断）' : ''}
          </pre>
        </section>
      )}
    </div>
  );
}
