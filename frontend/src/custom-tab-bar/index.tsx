import { useEffect, useState } from 'react';
import Taro, { useDidShow } from '@tarojs/taro';
import TabBar, { TAB_LIST, type TabKey } from '../components/TabBar';
import './index.scss';

/** 由当前页面路由推导高亮的 tab */
function resolveActive(): TabKey {
  const pages = Taro.getCurrentPages();
  const route = pages.length ? pages[pages.length - 1].route ?? '' : '';
  const hit = TAB_LIST.find((t) => t.path === `/${route}`);
  return hit ? hit.key : 'home';
}

/**
 * 微信自定义 tabBar：支持接收 `tabbar:hidden` 事件，在弹窗（如我的页选水平）展开时自动隐藏防止遮挡。
 */
export default function CustomTabBar() {
  const [active, setActive] = useState<TabKey>(resolveActive);
  const [hidden, setHidden] = useState(false);

  useDidShow(() => {
    setActive(resolveActive());
    setHidden(false);
  });

  useEffect(() => {
    const onToggle = (flag: unknown) => setHidden(Boolean(flag));
    Taro.eventCenter.on('tabbar:hidden', onToggle);
    return () => {
      Taro.eventCenter.off('tabbar:hidden', onToggle);
    };
  }, []);

  if (hidden) return null;
  return <TabBar fixed active={active} onTab={(path) => Taro.switchTab({ url: path })} />;
}
