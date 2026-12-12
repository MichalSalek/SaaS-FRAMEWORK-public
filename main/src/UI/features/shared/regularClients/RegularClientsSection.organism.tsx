// „Stały kontakt” section right under the hero of / and /for-stylists (owner, NF-R04:
// long-time clients leave without a word). Three equal cards: remembering where you left off, a
// good reason to get in touch, an easy way back for the client. Copy comes from each page's
// `heroNext` namespace, so the section carries no locale keys of its own.
import type { ReactNode } from 'react';
import {
  CalendarCheckIcon,
  ChatCircleTextIcon,
  NotebookIcon,
} from '@phosphor-icons/react';
import { FeatureCardMolecule } from '../../../components/FeatureCard/FeatureCard.molecule';
import { FeatureCardGridMolecule } from '../../../components/FeatureCard/FeatureCardGrid.molecule';
import { SectionComposition } from '../../../components/Section/Section.composition';
import { SectionHeaderMolecule } from '../../../components/SectionHeader/SectionHeader.molecule';
import styles from './RegularClientsSection.module.css';

export interface RegularClientsCopy {
  headline: string;
  lede: string;
  rememberTitle: string;
  rememberBody: string;
  reasonTitle: string;
  reasonBody: string;
  returnTitle: string;
  returnBody: string;
}

export function RegularClientsSectionOrganism({
  id,
  copy,
}: {
  /** Unique per page: anchors the heading id. */
  id: string;
  copy: RegularClientsCopy;
}) {
  const cards: Array<{
    key: string;
    icon: ReactNode;
    title: string;
    body: string;
  }> = [
    {
      key: 'remember',
      icon: <NotebookIcon size={22} weight='regular' />,
      title: copy.rememberTitle,
      body: copy.rememberBody,
    },
    {
      key: 'reason',
      icon: <ChatCircleTextIcon size={22} weight='regular' />,
      title: copy.reasonTitle,
      body: copy.reasonBody,
    },
    {
      key: 'return',
      icon: <CalendarCheckIcon size={22} weight='regular' />,
      title: copy.returnTitle,
      body: copy.returnBody,
    },
  ];
  return (
    <SectionComposition id={id} aria-labelledby={`${id}-heading`}>
      <SectionHeaderMolecule
        className={styles.header}
        titleId={`${id}-heading`}
        title={copy.headline}>
        {copy.lede}
      </SectionHeaderMolecule>
      <FeatureCardGridMolecule columns={3}>
        {cards.map(card => (
          <FeatureCardMolecule
            key={card.key}
            icon={card.icon}
            title={card.title}
            body={card.body}
          />
        ))}
      </FeatureCardGridMolecule>
    </SectionComposition>
  );
}
