import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';

let initialized = false;

export function initI18n() {
  if (initialized) return;
  initialized = true;
  i18n.use(initReactI18next).init({
    resources: {
      zh: {
        translation: {
          toggleLang: '切换到英文',
          newNote: '新建笔记',
          userContentHint: '下面这段是「用户内容」，语言切换不应翻译它：',
          emptyState: '还没有内容。',
          loadingState: '加载中…',
        },
      },
      en: {
        translation: {
          toggleLang: 'Switch to Chinese',
          newNote: 'New Note',
          userContentHint:
            'The text below is user content — language switching must not translate it:',
          emptyState: 'No content yet.',
          loadingState: 'Loading…',
        },
      },
    },
    lng: 'zh',
    fallbackLng: 'zh',
    interpolation: { escapeValue: false },
  });
}
