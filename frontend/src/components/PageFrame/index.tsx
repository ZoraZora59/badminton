import type { ReactNode } from 'react';
import { View, Text, ScrollView } from '@tarojs/components';
import { useNavMetrics } from '../../hooks/useNavMetrics';
import { goBack } from '../../utils/nav';
import BottomTab, { type TabKey } from '../BottomTab';
import './index.scss';

interface Props {
  /** 顶部小 header 标题 */
  title: string;
  /** 是否显示返回（默认显示）；tab 页根可关 */
  back?: boolean;
  /** 返回回调，默认安全返回（无上级回主页） */
  onBack?: () => void;
  /** header 右侧操作槽（自动避开微信胶囊） */
  headerRight?: ReactNode;
  /** 固定在 header 下、主体上方的次级头部（步骤条/轮次切换等，不随主体滚动） */
  subHeader?: ReactNode;
  /** 底部常驻 tab 高亮项；不传则不渲染底部 tab（任务子页或 tab 页原生接管） */
  activeTab?: TabKey;
  /** 底部操作区，浮在 tab 栏或底部安全区上方 */
  footer?: ReactNode;
  /** footer 去掉默认白底/分隔线，用页面背景（适配灰底操作区） */
  footerBare?: boolean;
  /** ScrollView 原生下拉刷新（避免与页面级 enablePullDownRefresh 冲突） */
  refresherEnabled?: boolean;
  refresherTriggered?: boolean;
  onRefresh?: () => void;
  /** 弹层/Modal：渲染在框架内、滚动区外，避免被 ScrollView 裁剪 */
  overlay?: ReactNode;
  children: ReactNode;
}

/**
 * 全站统一页面框架：动态胶囊对齐顶栏 + 可选次级头部 + 可滚动主体 + 可选底部操作区 + 可选底部 tab。
 */
export default function PageFrame({
  title,
  back = true,
  onBack,
  headerRight,
  subHeader,
  activeTab,
  footer,
  footerBare,
  refresherEnabled,
  refresherTriggered,
  onRefresh,
  overlay,
  children,
}: Props) {
  const nav = useNavMetrics();
  const hasFooterSafe = !activeTab;

  return (
    <View className="pf">
      <View className="pf__header">
        <View className="pf__statusbar" style={{ height: `${nav.statusBarHeight}px` }} />
        <View
          className="pf__bar"
          style={{
            height: `${nav.navBarHeight}px`,
            paddingRight: `${nav.capsuleReserve}px`,
          }}
        >
          {back ? (
            <View className="pf__back" onClick={onBack ?? goBack}>
              <Text className="pf__back-arrow">‹</Text>
            </View>
          ) : (
            <View className="pf__slot" />
          )}
          <Text className="pf__title">{title}</Text>
          <View className="pf__slot pf__slot--right">{headerRight}</View>
        </View>
      </View>

      {subHeader ? <View className="pf__subheader">{subHeader}</View> : null}

      <ScrollView
        scrollY
        className="pf__body"
        refresherEnabled={Boolean(refresherEnabled)}
        refresherTriggered={Boolean(refresherTriggered)}
        onRefresherRefresh={onRefresh}
      >
        {children}
      </ScrollView>

      {footer ? (
        <View
          className={`pf__footer ${footerBare ? 'pf__footer--bare' : ''} ${
            hasFooterSafe ? 'pf__footer--safe' : ''
          }`}
        >
          {footer}
        </View>
      ) : null}
      {activeTab ? <BottomTab active={activeTab} /> : null}
      {overlay}
    </View>
  );
}
