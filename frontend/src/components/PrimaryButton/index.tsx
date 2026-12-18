import { View } from '@tarojs/components';
import './index.scss';

interface Props {
  text: string;
  onClick?: () => void;
  variant?: 'solid' | 'outline';
  disabled?: boolean;
  loading?: boolean;
  block?: boolean;
}

/** 主操作按钮（≥44px 触达，支持 disabled/loading 防重复点击） */
export default function PrimaryButton({ text, onClick, variant = 'solid', disabled, loading, block = true }: Props) {
  const isDisabled = Boolean(disabled || loading);
  return (
    <View
      className={`bm-btn bm-btn--${variant} ${block ? 'bm-btn--block' : ''} ${isDisabled ? 'bm-btn--disabled' : ''}`}
      onClick={() => !isDisabled && onClick?.()}
    >
      {loading ? `${text}…` : text}
    </View>
  );
}
