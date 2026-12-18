import Taro from '@tarojs/taro';

/**
 * 响应式单位转换：让 JSX 内联尺寸（Avatar、Icon 等）与 SCSS 一样跟随 designWidth=375 缩放。
 * 单测环境下 Taro.pxTransform 不存在时回退为 `${n}px`。
 */
export function px(n: number): string {
  if (typeof Taro?.pxTransform === 'function') {
    return Taro.pxTransform(n);
  }
  return `${n}px`;
}
