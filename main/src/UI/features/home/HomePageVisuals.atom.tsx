import Image from 'next/image';
import { LP_ASSETS } from '../../assets/lpAssets';
import type { BENEFITS } from './homePageData';
import styles from './HomePage.module.css';

/* ─── Mini QR mockup for benefit 04 (Session Share) ─── */

export function MiniQrVisualAtom() {
  const cells = [
    [1, 1, 1, 0, 1, 1, 1],
    [1, 0, 1, 1, 1, 0, 1],
    [1, 1, 1, 0, 1, 1, 1],
    [0, 1, 0, 1, 0, 1, 0],
    [1, 1, 1, 0, 1, 1, 1],
    [1, 0, 1, 1, 1, 0, 1],
    [1, 1, 1, 0, 1, 1, 1],
  ];
  return (
    <svg
      viewBox='0 0 84 84'
      className={styles.benefitSvg}
      aria-hidden='true'
      focusable='false'>
      {cells.map((row, r) =>
        row.map((cell, c) =>
          cell ? (
            <rect
              key={`${r}-${c}`}
              x={c * 12}
              y={r * 12}
              width='10'
              height='10'
              rx='1.5'
              fill='currentColor'
            />
          ) : null
        )
      )}
    </svg>
  );
}

/** Illustrate only features with a useful visual; keep the other cards quiet. */
export function BenefitVisualAtom({
  kind,
}: {
  kind: (typeof BENEFITS)[number]['n'];
}) {
  if (kind === 'b1') {
    return (
      <div className={styles.benefitGalleryVisual} aria-hidden='true'>
        {/* Photos the playable gallery higher on the page does not show: the same nails
            twice on one page read as a copy (owner). File names do not describe
            the photos; these were checked on a contact sheet. */}
        {[
          LP_ASSETS.portfolio.nail49MediumMarbleAccent,
          LP_ASSETS.portfolio.nail53JellyOilDroplet,
          LP_ASSETS.hero.heroNail17GlazedKnit,
        ].map(src => (
          <div key={src} className={styles.benefitGalleryPhoto}>
            <Image
              src={src}
              alt=''
              fill
              sizes='(max-width: 767px) 25vw, 180px'
              quality={95}
            />
          </div>
        ))}
      </div>
    );
  }
  if (kind === 'b3') {
    return (
      <div className={styles.benefitConnectionVisual} aria-hidden='true'>
        <MiniQrVisualAtom />
      </div>
    );
  }
  if (kind !== 'b4') {
    return null;
  }
  return (
    <Image
      className={styles.benefitStoryImage}
      src={LP_ASSETS.process.clientBeforeVisit}
      alt=''
      width={1774}
      height={887}
      sizes='(max-width: 767px) 85vw, 700px'
      quality={95}
    />
  );
}
