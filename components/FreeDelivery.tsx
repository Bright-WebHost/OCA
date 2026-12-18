"use client";

import { useEffect, useMemo } from "react";
import { motion } from "framer-motion";

export function FreeDeliveryProgress({
  subtotal,
  target,
  className = "",
}: {
  subtotal: number;
  target: number;
  className?: string;
}) {
  const unlocked = subtotal >= target;
  const percent = Math.min(100, Math.round((subtotal / target) * 100));

  return (
    <div
      className={`fkFreeDeliveryBox ${
        unlocked ? "isUnlocked" : "isLocked"
      } ${className}`}
    >
      <p className="fkFreeDeliveryText">
        <span aria-hidden>{unlocked ? "🎉" : "🛵"}</span>
        {unlocked ? (
          <span>
            Yay! You&apos;ve unlocked <b>FREE delivery</b>
          </span>
        ) : (
          <span>
            Add <b>₹{target - subtotal}</b> more to get <b>FREE delivery</b>
          </span>
        )}
      </p>
      <div
        className="fkProgressBarTrack"
        role="progressbar"
        aria-valuenow={percent}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div
          className={`fkProgressBarFill ${unlocked ? "isSuccess" : ""}`}
          style={{ width: `${percent}%` }}
        />
      </div>
    </div>
  );
}

const CONFETTI_COLORS = [
  "#4c2819",
  "#995c37",
  "#16a34a",
  "#e2b488",
  "#3b82f6",
  "#ffffff",
];

export function Celebration({ onDone }: { onDone: () => void }) {
  useEffect(() => {
    const t = window.setTimeout(onDone, 2600);
    return () => window.clearTimeout(t);
  }, [onDone]);

  const pieces = useMemo(
    () =>
      Array.from({ length: 44 }, (_, i) => ({
        id: i,
        x: (Math.random() - 0.5) * 520,
        y: -(120 + Math.random() * 380),
        fall: 160 + Math.random() * 260,
        rotate: Math.random() * 720 - 360,
        size: 6 + Math.random() * 8,
        color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
        delay: Math.random() * 0.12,
        round: i % 3 === 0,
      })),
    [],
  );

  return (
    <div
      className="fkCelebrationOverlay"
      aria-hidden
    >
      <div className="fkConfettiCenter">
        {pieces.map((p) => (
          <motion.span
            key={p.id}
            className="fkConfettiPiece"
            style={{
              width: p.size,
              height: p.round ? p.size : p.size * 0.5,
              background: p.color,
              borderRadius: p.round ? 999 : 2,
            }}
            initial={{ x: 0, y: 0, opacity: 1, rotate: 0, scale: 0.6 }}
            animate={{
              x: p.x,
              y: [0, p.y, p.y + p.fall],
              opacity: [1, 1, 0],
              rotate: p.rotate,
              scale: 1,
            }}
            transition={{
              duration: 2.1,
              delay: p.delay,
              ease: "easeOut",
              times: [0, 0.45, 1],
            }}
          />
        ))}
      </div>
      <div className="fkCelebrationBannerWrap">
        <motion.div
          initial={{ y: -60, opacity: 0, scale: 0.9 }}
          animate={{ y: 0, opacity: 1, scale: 1 }}
          exit={{ opacity: 0 }}
          transition={{ type: "spring", damping: 14, stiffness: 220 }}
          className="fkCelebrationBanner"
        >
          🎉 Free delivery unlocked!
        </motion.div>
      </div>
    </div>
  );
}
