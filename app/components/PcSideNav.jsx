'use client';

import { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { Home, TrendingUp } from 'lucide-react';
import { useIsMobile } from '../hooks/useIsMobile';

const TABS = {
  home: { label: '首页', Icon: Home },
  market: { label: '行情', Icon: TrendingUp }
};

/** 桌面端悬浮球：显示要去的页面，点一下切换；挡住内容时可以拖开。手机端用底部导航 */
export default function PcSideNav({ value, onChange }) {
  const [mounted, setMounted] = useState(false);
  const isMobile = useIsMobile();
  const areaRef = useRef(null);
  const draggedRef = useRef(false);

  useEffect(() => setMounted(true), []);

  if (!mounted || isMobile) return null;

  const target = value === 'home' ? 'market' : 'home';
  const { label, Icon } = TABS[target];

  return (
    <nav className="nav-ball-area" ref={areaRef} aria-label="页面切换">
      <motion.button
        type="button"
        className="nav-ball"
        aria-label={`切换到${label}`}
        drag
        dragConstraints={areaRef}
        dragMomentum={false}
        dragElastic={0}
        onPointerDown={() => {
          draggedRef.current = false;
        }}
        onDragStart={() => {
          draggedRef.current = true;
        }}
        onClick={(event) => {
          // 拖完松手也会触发 click，不算点击；键盘触发的 click（detail 为 0）照常切换
          if (draggedRef.current && event.detail) return;
          onChange(target);
        }}
      >
        <Icon size={20} aria-hidden="true" />
        {label}
      </motion.button>
    </nav>
  );
}
