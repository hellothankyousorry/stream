import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { initI18n } from '../i18n';

// 初始化 i18n（模块加载时）
initI18n();

export function I18nPrototype() {
  const { t, i18n } = useTranslation();
  const [noteContent, setNoteContent] = useState('这是我的笔记内容，语言切换不应翻译它。');

  const toggleLang = () => {
    const next = i18n.language === 'zh' ? 'en' : 'zh';
    i18n.changeLanguage(next);
  };

  return (
    <div>
      <section className="proto-section">
        <h2>国际化原型（i18next）</h2>
        <p className="proto-hint">验证 UI 文案中英文切换，且不翻译用户内容。</p>
        <div className="proto-row">
          <button className="proto-btn" onClick={toggleLang}>
            {t('toggleLang')}
          </button>
          <span className="proto-hint">
            当前语言：{i18n.language === 'zh' ? '中文' : 'English'}
          </span>
        </div>
      </section>

      <section className="proto-section">
        <h3 className="proto-section__sub">{t('newNote')}</h3>
        <input
          className="proto-input"
          value={noteContent}
          onChange={(e) => setNoteContent(e.target.value)}
        />
        <div className="proto-hint" style={{ marginTop: 12 }}>
          {t('userContentHint')}
        </div>
        <div className="notes-reader__content">{noteContent}</div>
        <div className="proto-hint" style={{ marginTop: 12 }}>
          {t('emptyState')} / {t('loadingState')}
        </div>
      </section>
    </div>
  );
}
