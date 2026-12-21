import { Megaphone20Regular } from '@fluentui/react-icons';
import type { ReactNode } from 'react';

import { useTranslation } from '../../i18n/translation';
import { Panel, RouteLink } from '@floway-dev/web-ui';
import { Text } from '@floway-dev/web-winui';

const INLINE_TOKEN_RE = /(\*\*[^*\n]+\*\*|`[^`\n]+`|\[[^\]\n]+\]\(https?:\/\/[^\s)]+\))/g;

const renderInline = (text: string, keyPrefix: string): ReactNode[] => {
  const parts = text.split(INLINE_TOKEN_RE);
  return parts.map((part, index) => {
    const key = `${keyPrefix}-${index}`;
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return <strong className="font-fui-semibold text-fui-fg1" key={key}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          className="px-1.5 py-0.5 rounded bg-[var(--winui-subtle-fill-secondary)] font-mono"
          key={key}
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    const linkMatch = /^\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)$/.exec(part);
    if (linkMatch) {
      return (
        <a
          className="text-[var(--colorBrandForegroundLink)] underline underline-offset-2 hover:text-[var(--colorBrandForegroundLinkHover)]"
          href={linkMatch[2]}
          key={key}
          rel="noopener noreferrer"
          target="_blank"
        >
          {linkMatch[1]}
        </a>
      );
    }
    return part;
  });
};

const renderAnnouncementBlocks = (content: string): ReactNode[] => {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let listItems: string[] = [];

  const flushList = (keyIndex: number) => {
    if (listItems.length === 0) return;
    const items = listItems;
    listItems = [];
    blocks.push(
      <ul className="list-disc pl-5 m-0 flex flex-col gap-1" key={`ul-${keyIndex}`}>
        {items.map((item, idx) => (
          <li className="text-[13px] leading-5 text-fui-fg2" key={idx}>
            {renderInline(item, `li-${keyIndex}-${idx}`)}
          </li>
        ))}
      </ul>,
    );
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!.trim();
    if (line === '') {
      flushList(i);
      continue;
    }
    if (/^[-*]\s+/.test(line)) {
      listItems.push(line.replace(/^[-*]\s+/, ''));
      continue;
    }
    flushList(i);
    if (/^#{1,3}\s+/.test(line)) {
      const headingText = line.replace(/^#{1,3}\s+/, '');
      blocks.push(
        <Text className="font-fui-semibold text-fui-fg1" key={`h-${i}`} size={300}>
          {renderInline(headingText, `h-${i}`)}
        </Text>,
      );
    } else {
      blocks.push(
        <p className="m-0 text-[13px] leading-5 text-fui-fg2" key={`p-${i}`}>
          {renderInline(line, `p-${i}`)}
        </p>,
      );
    }
  }
  flushList(lines.length);
  return blocks;
};

export function OverviewAnnouncementCard({
  announcement,
  isAdmin,
}: {
  announcement: string | null;
  isAdmin: boolean;
}) {
  const { t } = useTranslation();
  if (!announcement || announcement.trim() === '') return null;

  return (
    <Panel className="!p-4 border-l-[3px] border-l-[var(--colorBrandForeground1)]">
      <div className="flex flex-col gap-2 min-w-0">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Megaphone20Regular aria-hidden="true" className="text-[var(--colorBrandForeground1)] flex-none" />
            <Text size={300} weight="semibold">{t('overview.announcement.title')}</Text>
          </div>
          {isAdmin && (
            <RouteLink to="/dashboard/admin/site-settings">
              {t('overview.announcement.edit')}
            </RouteLink>
          )}
        </div>
        <div className="flex flex-col gap-1.5 min-w-0">
          {renderAnnouncementBlocks(announcement)}
        </div>
      </div>
    </Panel>
  );
}
