import { useEffect, useState } from 'react';

interface Props {
  score: number;
  size?: 'sm' | 'md' | 'lg';
}

export function scoreColor(score: number): string {
  if (score >= 80) return 'var(--sage)';
  if (score >= 65) return 'var(--amber)';
  if (score >= 50) return 'var(--line-strong)';
  return 'var(--danger)';
}

export function ScoreRing({ score, size = 'md' }: Props) {
  const [progress, setProgress] = useState(0);
  const dimensions = { sm: 34, md: 46, lg: 92 }[size];
  const stroke = size === 'lg' ? 5 : 3;
  const radius = (dimensions - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (progress / 100) * circumference;

  useEffect(() => {
    const timer = window.setTimeout(() => setProgress(score), 80);
    return () => window.clearTimeout(timer);
  }, [score]);

  return (
    <span className={`score-ring ${size}`} aria-label={`Match score ${score} out of 100`} title={`${score}/100`}>
      <svg width={dimensions} height={dimensions} role="img">
        <circle className="track" cx={dimensions / 2} cy={dimensions / 2} r={radius} fill="none" strokeWidth={stroke} />
        <circle
          className="value"
          cx={dimensions / 2}
          cy={dimensions / 2}
          r={radius}
          fill="none"
          strokeWidth={stroke}
          stroke={scoreColor(score)}
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          strokeLinecap="butt"
        />
        <text x="50%" y="52%" textAnchor="middle" dominantBaseline="middle">
          {score}
        </text>
      </svg>
    </span>
  );
}
