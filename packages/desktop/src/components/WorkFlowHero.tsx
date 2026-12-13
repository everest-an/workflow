/**
 * WorkFlow hero section.
 * Used on empty state / first-load screens.
 */
import { useState } from 'react';
import logoUrl from '../assets/svg.png';

// Attempt to import the hero image; gracefully fall back if it is not present.
let heroImageUrl: string | null = null;
try {
  // @ts-ignore dynamic import may fail if the optional asset is not present.
  heroImageUrl = new URL('../assets/workflow-hero.png', import.meta.url).href;
} catch {
  heroImageUrl = null;
}

interface WorkFlowHeroProps {
  showMarquee?: boolean;
  subtitle?: string;
  size?: 'sm' | 'md' | 'lg';
}

const STATS = [
  'WorkFlow',
  '95.6% Recall@5',
  '0 LLM calls on recall',
  '8 parallel agents',
  'Persistent Memory',
  'Windows / macOS / Linux',
  '247K+ OpenClaw Stars',
  'WorkFlow',
  '95.6% Recall@5',
  '0 LLM calls on recall',
  '8 parallel agents',
  'Persistent Memory',
  'Windows / macOS / Linux',
  '247K+ OpenClaw Stars',
];

export default function WorkFlowHero({ showMarquee = true, subtitle, size = 'md' }: WorkFlowHeroProps) {
  const [imgLoaded, setImgLoaded] = useState(false);
  const [imgError, setImgError] = useState(false);

  const sizeMap = {
    sm: { container: 'w-16 h-16', logo: 'w-full h-full', heading: 'text-xl', sub: 'text-xs' },
    md: { container: 'w-28 h-28', logo: 'w-full h-full', heading: 'text-3xl', sub: 'text-sm' },
    lg: { container: 'w-40 h-40', logo: 'w-full h-full', heading: 'text-5xl', sub: 'text-base' },
  };
  const sz = sizeMap[size];

  return (
    <div className="flex flex-col items-center gap-4 select-none">
      <div className={`relative ${sz.container}`}>
        <div
          className="absolute inset-[-30%] rounded-full pointer-events-none"
          style={{
            background: 'radial-gradient(circle, rgba(148, 148, 148, 0.25) 0%, rgba(113, 113, 113, 0.15) 40%, transparent 70%)',
            animation: 'workflow-glow-pulse 4s ease-in-out infinite',
          }}
        />

        <div className={`${sz.container} workflow-jellyfish-frame relative z-10 flex items-center justify-center`}>
          {heroImageUrl && !imgError ? (
            <>
              <img
                src={heroImageUrl}
                alt="WorkFlow"
                className={`w-full h-full object-cover transition-opacity duration-700 ${imgLoaded ? 'opacity-100' : 'opacity-0'}`}
                onLoad={() => setImgLoaded(true)}
                onError={() => setImgError(true)}
              />
              {!imgLoaded && (
                <img src={logoUrl} alt="WorkFlow" className={`absolute inset-0 ${sz.logo} rounded-full object-cover`} />
              )}
            </>
          ) : (
            <img src={logoUrl} alt="WorkFlow" className={`${sz.logo} rounded-full object-cover`} />
          )}
        </div>
      </div>

      <div className="text-center">
        <h2 className={`${sz.heading} font-bold tracking-tight workflow-brand-text leading-none`}>
          WorkFlow
        </h2>
        {subtitle && (
          <p className={`${sz.sub} text-zinc-500 mt-1.5`}>{subtitle}</p>
        )}
      </div>

      {showMarquee && (
        <div className="workflow-marquee-wrap w-full max-w-xs">
          <div className="workflow-marquee-track gap-4">
            {STATS.map((stat, i) => (
              <span
                key={i}
                className="workflow-stat-pill whitespace-nowrap flex-shrink-0"
              >
                {stat}
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
