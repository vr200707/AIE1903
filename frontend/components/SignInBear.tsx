"use client";

import { useEffect, useId, useRef } from "react";

/** 眼白半径（SVG 用户单位），瞳孔位移按该半径比例裁剪，保证任何尺寸下都不越出眼白 */
const EYE_R_USER = 9.5;
/** 瞳孔最大位移占眼白半径的比例 */
const PUPIL_RATIO = 0.42;
/** 光标超过该屏幕像素距离后，瞳孔位移 / 头部倾斜封顶 */
const FULL_STRENGTH_PX = 200;
/** 头部随光标水平方向轻微倾斜的最大角度（度） */
const MAX_HEAD_TILT = 2.5;

/**
 * 登录页北极熊：占据左侧展示区的大号吉祥物。
 * - 瞳孔随鼠标光标移动（SVG 单位比例裁剪，缩放后依然不越界）
 * - 头部随光标水平方向轻微倾斜
 * - 复用 globals.css 的待机摇摆 / 呼吸 / 眨眼动画
 * - prefers-reduced-motion 时停用跟随与倾斜，仅保留静态形象
 */
export default function SignInBear({ className = "" }: { className?: string }) {
  // 同页可能渲染桌面/移动两个实例，渐变 id 必须唯一，避免 url(#id) 串引
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const furId = `bear-fur-${uid}`;
  const bellyId = `bear-belly-${uid}`;
  const scarfId = `bear-scarf-${uid}`;

  const eyeRefs = useRef<(SVGCircleElement | null)[]>([]);
  const pupilRefs = useRef<(SVGGElement | null)[]>([]);
  const headRef = useRef<SVGGElement | null>(null);

  useEffect(() => {
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    let raf = 0;
    const onMove = (e: MouseEvent) => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        // 以左眼为基准算方向与强度，两只眼朝向保持一致
        const first = eyeRefs.current[0];
        let nx = 0;
        let ny = 0;
        let strength = 0;
        if (first) {
          const rect = first.getBoundingClientRect();
          const dx = e.clientX - (rect.left + rect.width / 2);
          const dy = e.clientY - (rect.top + rect.height / 2);
          const dist = Math.hypot(dx, dy) || 1;
          nx = dx / dist;
          ny = dy / dist;
          strength = Math.min(1, dist / FULL_STRENGTH_PX);
        }
        const maxUser = EYE_R_USER * PUPIL_RATIO;
        const tx = nx * maxUser * strength;
        const ty = ny * maxUser * strength;
        pupilRefs.current.forEach((pupil) => {
          pupil?.setAttribute("transform", `translate(${tx.toFixed(2)} ${ty.toFixed(2)})`);
        });
        headRef.current?.setAttribute(
          "transform",
          `rotate(${(nx * strength * MAX_HEAD_TILT).toFixed(2)} 110 92)`,
        );
      });
    };
    window.addEventListener("mousemove", onMove);
    return () => {
      window.removeEventListener("mousemove", onMove);
      cancelAnimationFrame(raf);
    };
  }, []);

  return (
    <svg
      viewBox="0 0 220 250"
      className={`bear-svg ${className}`}
      role="img"
      aria-label="Polar bear mascot whose eyes follow your cursor"
    >
      <defs>
        <radialGradient id={furId} cx="42%" cy="28%" r="85%">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="65%" stopColor="#f3f9fd" />
          <stop offset="100%" stopColor="#dceaf4" />
        </radialGradient>
        <radialGradient id={bellyId} cx="50%" cy="35%" r="80%">
          <stop offset="0%" stopColor="#f4f9fd" />
          <stop offset="100%" stopColor="#dceaf4" />
        </radialGradient>
        <linearGradient id={scarfId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#357895" />
          <stop offset="100%" stopColor="#1f5871" />
        </linearGradient>
      </defs>

      {/* 地面阴影 */}
      <ellipse className="bear-shadow" cx="110" cy="234" rx="72" ry="10" fill="rgba(22,50,74,0.12)" />

      {/* 待机摇摆 + 呼吸：分层 transform，互不覆盖 */}
      <g className="bear-idle">
        <g className="bear-breathe">
          {/* 小尾巴 */}
          <circle cx="172" cy="150" r="10" fill={`url(#${furId})`} stroke="#cfdfec" strokeWidth="1.5" />
          {/* 手臂 */}
          <ellipse className="bear-arm bear-arm-l" cx="52" cy="170" rx="13" ry="26" fill={`url(#${furId})`} stroke="#cfdfec" strokeWidth="2" />
          <ellipse className="bear-arm bear-arm-r" cx="168" cy="170" rx="13" ry="26" fill={`url(#${furId})`} stroke="#cfdfec" strokeWidth="2" />
          {/* 身体 */}
          <ellipse cx="110" cy="176" rx="64" ry="56" fill={`url(#${furId})`} stroke="#cddfed" strokeWidth="2" />
          <ellipse cx="110" cy="190" rx="38" ry="36" fill={`url(#${bellyId})`} />
          {/* 脚掌与爪垫 */}
          <ellipse cx="76" cy="220" rx="20" ry="13" fill={`url(#${furId})`} stroke="#cddfed" strokeWidth="2" />
          <ellipse cx="144" cy="220" rx="20" ry="13" fill={`url(#${furId})`} stroke="#cddfed" strokeWidth="2" />
          <ellipse cx="76" cy="222" rx="9" ry="6" fill="#d3e4f0" />
          <ellipse cx="144" cy="222" rx="9" ry="6" fill="#d3e4f0" />
          {/* 围巾 */}
          <path d="M46 140 Q110 162 174 140 L174 154 Q110 176 46 154 Z" fill={`url(#${scarfId})`} />
          <path d="M148 150 L172 156 L164 192 L146 186 Z" fill="#1f5871" />
          <path d="M150 158 L168 163 M149 170 L166 175 M148 182 L163 187" stroke="#6ba3bf" strokeWidth="1.5" strokeLinecap="round" />

          {/* 头部整体：随光标轻微倾斜（旋转中心为头部中心 110,92） */}
          <g ref={headRef}>
            {/* 耳朵 */}
            <circle cx="70" cy="50" r="15" fill={`url(#${furId})`} stroke="#cddfed" strokeWidth="2" />
            <circle cx="150" cy="50" r="15" fill={`url(#${furId})`} stroke="#cddfed" strokeWidth="2" />
            <circle cx="70" cy="51" r="8" fill="#d3e4f0" />
            <circle cx="150" cy="51" r="8" fill="#d3e4f0" />
            {/* 头 */}
            <circle cx="110" cy="92" r="54" fill={`url(#${furId})`} stroke="#cddfed" strokeWidth="2" />
            {/* 腮红 */}
            <circle cx="70" cy="108" r="7" fill="#f4d9e2" opacity="0.75" />
            <circle cx="150" cy="108" r="7" fill="#f4d9e2" opacity="0.75" />

            {/* 眼睛：眼白 + 可动瞳孔 + 周期眨眼眼睑 */}
            <circle
              ref={(el) => {
                eyeRefs.current[0] = el;
              }}
              cx="90"
              cy="86"
              r={EYE_R_USER}
              fill="#ffffff"
              stroke="#b9d0e0"
              strokeWidth="1.5"
            />
            <circle
              ref={(el) => {
                eyeRefs.current[1] = el;
              }}
              cx="130"
              cy="86"
              r={EYE_R_USER}
              fill="#ffffff"
              stroke="#b9d0e0"
              strokeWidth="1.5"
            />
            <g
              ref={(el) => {
                pupilRefs.current[0] = el;
              }}
            >
              <circle cx="90" cy="86" r="5" fill="#16324a" />
              <circle cx="88.2" cy="84.2" r="1.7" fill="#ffffff" />
            </g>
            <g
              ref={(el) => {
                pupilRefs.current[1] = el;
              }}
            >
              <circle cx="130" cy="86" r="5" fill="#16324a" />
              <circle cx="128.2" cy="84.2" r="1.7" fill="#ffffff" />
            </g>
            {/* 眼睑：与头部浅色同色，scaleY 实现眨眼 */}
            <ellipse className="bear-eyelid" cx="90" cy="86" rx="9.5" ry="9.5" fill="#f3f9fd" />
            <ellipse className="bear-eyelid delay" cx="130" cy="86" rx="9.5" ry="9.5" fill="#f3f9fd" />

            {/* 口鼻区 */}
            <ellipse cx="110" cy="113" rx="27" ry="21" fill="#e6f1f8" stroke="#d3e2ee" strokeWidth="1.5" />
            <ellipse cx="110" cy="101" rx="7.5" ry="5.5" fill="#16324a" />
            <ellipse cx="107.5" cy="99.2" rx="2.2" ry="1.4" fill="rgba(255,255,255,0.55)" />
            <path d="M110 106.5 L110 114 M110 114 Q103 120 98 115 M110 114 Q117 120 122 115" stroke="#16324a" strokeWidth="2" fill="none" strokeLinecap="round" />
          </g>
        </g>
      </g>
    </svg>
  );
}
