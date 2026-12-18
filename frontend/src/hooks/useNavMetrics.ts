import { useMemo } from 'react';
import Taro from '@tarojs/taro';

export interface NavMetrics {
  /** 系统状态栏高度（逻辑 px，严禁走 pxTransform） */
  statusBarHeight: number;
  /** 导航内容行高度（逻辑 px，对齐微信胶囊垂直居中） */
  navBarHeight: number;
  /** 顶栏总高 = statusBarHeight + navBarHeight */
  totalHeight: number;
  /** 右侧胶囊留白（逻辑 px，防止标题/右侧按钮被右上角胶囊遮挡） */
  capsuleReserve: number;
}

/**
 * 读取真机状态栏与微信右上角胶囊位置。
 * 返回值全为微信逻辑 px，仅用于内联 `style={{ height: \`${n}px\` }}`，不可转成 rpx。
 */
export function useNavMetrics(): NavMetrics {
  return useMemo(() => {
    let statusBarHeight = 20;
    let windowWidth = 375;

    try {
      const win = Taro.getWindowInfo?.();
      if (win) {
        if (typeof win.statusBarHeight === 'number' && win.statusBarHeight > 0) {
          statusBarHeight = win.statusBarHeight;
        }
        if (typeof win.windowWidth === 'number' && win.windowWidth > 0) {
          windowWidth = win.windowWidth;
        }
      } else {
        const sys = Taro.getSystemInfoSync?.();
        if (sys?.statusBarHeight) statusBarHeight = sys.statusBarHeight;
        if (sys?.windowWidth) windowWidth = sys.windowWidth;
      }
    } catch {
      // 单测或受限环境兜底默认值
    }

    let navBarHeight = 44;
    let capsuleReserve = 98;
    try {
      const rect = Taro.getMenuButtonBoundingClientRect?.();
      if (rect && rect.height > 0 && rect.width > 0) {
        const topGap = Math.max(4, rect.top - statusBarHeight);
        navBarHeight = Math.max(40, rect.height + topGap * 2);
        capsuleReserve = Math.max(88, Math.ceil(windowWidth - rect.left + 8));
      }
    } catch {
      // 非胶囊环境沿用默认值
    }

    return {
      statusBarHeight,
      navBarHeight,
      totalHeight: statusBarHeight + navBarHeight,
      capsuleReserve,
    };
  }, []);
}
