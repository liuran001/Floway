import type { NavItemProps } from '@fluentui/react-components';
import {
  DismissRegular,
  PanelLeftContractRegular,
  PanelLeftExpandRegular,
  ShareIos20Color,
} from '@fluentui/react-icons';
import { useId, useRef } from 'react';
import type { MouseEventHandler } from 'react';
import { useLinkClickHandler, useLocation, useNavigation } from 'react-router';

import type { AuthUser } from '../../api/auth';
import { useTranslation } from '../../i18n/translation';
import { useAuthStore } from '../../stores/auth-store';
import { FlowayLogo } from '../logo';
import { accountPage, dashboardPages, navGroups } from './pages';
import { pageNavigation } from '@floway-dev/web-lib';
import { ConfirmDialog, useDialogInvocation } from '@floway-dev/web-ui';
import { ScrollArea } from '@floway-dev/web-ui/scroll-area';
import {
  Button,
  NavDrawer,
  NavDrawerBody,
  NavDrawerFooter,
  NavDrawerHeader,
  NavItem,
  NavSectionHeader,
  NavSelectionIndicator,
  Tooltip,
  makeStyles,
  mergeClasses,
} from '@floway-dev/web-winui';

const useStyles = makeStyles({
  // 36px is a floor rather than a fixed height, so a two-line label lengthens
  // the row instead of being cut. The left-pane template's 40px icon column
  // plus the presenter's 4 puts the label at 44; Fluent's icon slot is 20px
  // wide, so the gap carrying the label to that 44 is 12 rather than 16.
  // https://github.com/microsoft/microsoft-ui-xaml/blob/188f602b27cdb47572b28c380e9c087b02e1ccee/controls/dev/NavigationView/NavigationView_themeresources.xaml#L208
  // https://github.com/microsoft/microsoft-ui-xaml/blob/188f602b27cdb47572b28c380e9c087b02e1ccee/controls/dev/NavigationView/NavigationView_themeresources.xaml#L217
  // https://github.com/microsoft/microsoft-ui-xaml/blob/188f602b27cdb47572b28c380e9c087b02e1ccee/controls/dev/NavigationView/NavigationView_themeresources.xaml#L219
  // https://github.com/microsoft/microsoft-ui-xaml/blob/188f602b27cdb47572b28c380e9c087b02e1ccee/controls/dev/NavigationView/NavigationView_themeresources.xaml#L251
  // https://github.com/microsoft/microsoft-ui-xaml/blob/188f602b27cdb47572b28c380e9c087b02e1ccee/controls/dev/NavigationView/NavigationView_themeresources.xaml#L604-L616
  // https://github.com/microsoft/microsoft-ui-xaml/blob/188f602b27cdb47572b28c380e9c087b02e1ccee/controls/dev/NavigationView/NavigationViewItemPresenter.cpp#L286-L290
  item: {
    gap: '12px',
    minHeight: '36px',
    overflow: 'hidden',
    paddingBottom: '8px',
    paddingLeft: '12px',
    paddingRight: '14px',
    paddingTop: '8px',
    whiteSpace: 'nowrap',
  },
  // Compact pane keeps the 20px glyph at left: 12px inside the 44px rail slot
  // (12 + 20 + 12 = 44), so icons stay anchored with zero horizontal jump
  // while the sidebar width transitions.
  itemCollapsed: {
    gap: 0,
    paddingLeft: '12px',
    paddingRight: '12px',
  },
  itemLabel: {
    display: 'inline-block',
    maxWidth: '200px',
    opacity: 1,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    transitionDuration: 'var(--winui-expand-animation-duration)',
    transitionProperty: 'opacity, max-width',
    transitionTimingFunction: 'var(--winui-control-fast-out-slow-in-easing)',
    whiteSpace: 'nowrap',
    '@media (prefers-reduced-motion: reduce)': {
      transitionDuration: 'var(--winui-reduced-motion-duration)',
    },
  },
  itemLabelCollapsed: {
    maxWidth: 0,
    opacity: 0,
    transitionDuration: 'var(--winui-collapse-animation-duration)',
  },
  header: {
    paddingBottom: '16px',
    paddingLeft: '20px',
    paddingRight: '20px',
    paddingTop: '16px',
    transitionDuration: 'var(--winui-expand-animation-duration)',
    transitionProperty: 'padding',
    transitionTimingFunction: 'var(--winui-control-fast-out-slow-in-easing)',
    '@media (prefers-reduced-motion: reduce)': {
      transitionDuration: 'var(--winui-reduced-motion-duration)',
    },
  },
  headerCollapsed: {
    paddingLeft: '16px',
    paddingRight: '16px',
    transitionDuration: 'var(--winui-collapse-animation-duration)',
  },
  logoSlot: {
    display: 'flex',
    flexGrow: 1,
    flexShrink: 1,
    marginRight: '8px',
    maxWidth: '280px',
    minWidth: 0,
    opacity: 1,
    overflow: 'hidden',
    transitionDuration: 'var(--winui-expand-animation-duration)',
    transitionProperty: 'max-width, opacity, margin-right',
    transitionTimingFunction: 'var(--winui-control-fast-out-slow-in-easing)',
    '@media (prefers-reduced-motion: reduce)': {
      transitionDuration: 'var(--winui-reduced-motion-duration)',
    },
  },
  logoSlotCollapsed: {
    flexGrow: 0,
    marginRight: 0,
    maxWidth: 0,
    opacity: 0,
    pointerEvents: 'none',
    transitionDuration: 'var(--winui-collapse-animation-duration)',
  },
  sectionHeaderWrap: {
    maxHeight: '44px',
    opacity: 1,
    overflow: 'hidden',
    transitionDuration: 'var(--winui-expand-animation-duration)',
    transitionProperty: 'max-height, opacity',
    transitionTimingFunction: 'var(--winui-control-fast-out-slow-in-easing)',
    '@media (prefers-reduced-motion: reduce)': {
      transitionDuration: 'var(--winui-reduced-motion-duration)',
    },
  },
  sectionHeaderWrapCollapsed: {
    maxHeight: 0,
    opacity: 0,
    transitionDuration: 'var(--winui-collapse-animation-duration)',
  },
  sectionDivider: {
    backgroundColor: 'var(--winui-divider-stroke-default)',
    height: '1px',
    marginBottom: 0,
    marginLeft: '8px',
    marginRight: '8px',
    marginTop: 0,
    maxHeight: 0,
    opacity: 0,
    overflow: 'hidden',
    transitionDuration: 'var(--winui-collapse-animation-duration)',
    transitionProperty: 'max-height, opacity, margin-top, margin-bottom',
    transitionTimingFunction: 'var(--winui-control-fast-out-slow-in-easing)',
    '@media (prefers-reduced-motion: reduce)': {
      transitionDuration: 'var(--winui-reduced-motion-duration)',
    },
  },
  sectionDividerVisible: {
    marginBottom: '8px',
    marginTop: '8px',
    maxHeight: '1px',
    opacity: 1,
    transitionDuration: 'var(--winui-expand-animation-duration)',
  },
  // ShareIos draws its tray opening upward. Turned a quarter clockwise the
  // arrow leaves to the right, which is the direction a sign-out reads in.
  signOutIcon: {
    transform: 'rotate(90deg)',
  },
});

// WinUI hangs the pill off the leading edge of the presenter's content root
// with no margin of its own.
// https://github.com/microsoft/microsoft-ui-xaml/blob/188f602b27cdb47572b28c380e9c087b02e1ccee/controls/dev/NavigationView/NavigationView_themeresources.xaml#L220-L222
// https://github.com/microsoft/microsoft-ui-xaml/blob/188f602b27cdb47572b28c380e9c087b02e1ccee/controls/dev/NavigationView/NavigationView_themeresources.xaml#L600-L603
const NAV_INDICATOR_INSET = 0;

function SidebarLink({ collapsed = false, icon, label, onNavigate, pending, to }: {
  collapsed?: boolean | undefined;
  icon: NavItemProps['icon'];
  label: string;
  onNavigate?: (() => void) | undefined;
  pending: boolean;
  to: string;
}) {
  const styles = useStyles();
  const handleLinkClick = useLinkClickHandler(to, pageNavigation);
  const handleClick: MouseEventHandler<HTMLAnchorElement> = event => {
    const followsInThisView = event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
    handleLinkClick(event);
    if (followsInThisView) onNavigate?.();
  };
  const item = (
    <NavItem
      as="a"
      className={mergeClasses(styles.item, collapsed && styles.itemCollapsed)}
      data-nav-pending={pending || undefined}
      data-nav-value={to}
      href={to}
      icon={icon}
      onClick={handleClick}
      value={to}
    >
      <span
        aria-hidden={collapsed || undefined}
        className={mergeClasses(styles.itemLabel, collapsed && styles.itemLabelCollapsed)}
      >
        {label}
      </span>
    </NavItem>
  );
  return collapsed
    ? <Tooltip content={label} positioning="after" relationship="label">{item}</Tooltip>
    : item;
}

const AccountIcon = accountPage.icon;

export function Sidebar({
  collapsed = false,
  onNavigate,
  onToggleCollapse,
  user,
}: {
  collapsed?: boolean | undefined;
  onNavigate?: (() => void) | undefined;
  onToggleCollapse?: (() => void) | undefined;
  user: AuthUser;
}) {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const navigation = useNavigation();
  const logout = useAuthStore(state => state.logout);
  const styles = useStyles();
  const logoutDialog = useDialogInvocation<void>();
  // Signing out redirects away and unmounts this sidebar, so it waits for the
  // dialog's exit. The exit also runs on a dismissal, so only a confirmed one
  // signs out.
  const signOutConfirmed = useRef(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const footerRef = useRef<HTMLDivElement>(null);
  // Color icons carry hardcoded gradient ids, so two mounted drawers would
  // collide on them; the separators React puts in useId() are illegal inside
  // url(#…).
  const iconIdPrefix = useId().replace(/[^a-zA-Z0-9]/g, '');
  const valueForPath = (path: string) =>
    dashboardPages.find(page => (
      page.to === '/dashboard'
        ? path === '/dashboard' || path === '/dashboard/'
        : path === page.to || path.startsWith(`${page.to}/`)
    ))?.to ?? '';
  const selectedValue = valueForPath(pathname);
  const pendingValue = navigation.location ? valueForPath(navigation.location.pathname) : '';
  const visibleGroups = navGroups
    .filter(group => !group.adminOnly || user.isAdmin)
    .map(group => ({
      ...group,
      items: group.items.filter(item => (!item.adminOnly || user.isAdmin)
        && (!item.permissions || user.canViewPermissions)
        && (!item.upstreams || user.canViewUpstreams)),
    }))
    .filter(group => group.items.length > 0);
  const signOutLabel = t('auth.logout.label');
  const signOutItem = (
    <NavItem
      className={mergeClasses(styles.item, collapsed && styles.itemCollapsed)}
      icon={<ShareIos20Color className={styles.signOutIcon} idPrefix={iconIdPrefix} />}
      value="logout"
    >
      <span
        aria-hidden={collapsed || undefined}
        className={mergeClasses(styles.itemLabel, collapsed && styles.itemLabelCollapsed)}
      >
        {signOutLabel}
      </span>
    </NavItem>
  );

  return <>
    <NavDrawer
      aria-label={t('app.navigation.label')}
      className="!bg-transparent !h-full !max-w-none !w-full"
      density="medium"
      onNavItemSelect={(_, data) => {
        if (data.value === 'logout') {
          signOutConfirmed.current = false;
          logoutDialog.open();
        }
      }}
      open
      selectedValue={selectedValue}
      surfaceMotion={null}
      type="inline"
    >
      <NavDrawerHeader className={mergeClasses('!bg-transparent', styles.header, collapsed && styles.headerCollapsed)}>
        <div className="flex items-center min-h-10">
          <div
            aria-hidden={collapsed || undefined}
            className={mergeClasses(styles.logoSlot, collapsed && styles.logoSlotCollapsed)}
            inert={collapsed}
          >
            <FlowayLogo onNavigate={onNavigate} to="/dashboard" />
          </div>
          {onNavigate ? (
            <Button
              appearance="subtle"
              aria-label={t('app.navigation.close')}
              className="flex-none"
              icon={<DismissRegular />}
              onClick={onNavigate}
            />
          ) : onToggleCollapse ? (
            <Tooltip
              content={t(collapsed ? 'app.navigation.expand' : 'app.navigation.collapse')}
              positioning="after"
              relationship="label"
            >
              <Button
                appearance="subtle"
                aria-expanded={!collapsed}
                className="flex-none"
                icon={collapsed ? <PanelLeftExpandRegular /> : <PanelLeftContractRegular />}
                onClick={onToggleCollapse}
              />
            </Tooltip>
          ) : null}
        </div>
      </NavDrawerHeader>
      <NavDrawerBody className="!bg-transparent overflow-hidden !p-0">
        <ScrollArea axes="vertical" className="h-full min-h-0" contentClassName="px-[10px]" noTabIndex>
          <div className="relative" ref={bodyRef}>
            <NavSelectionIndicator containerRef={bodyRef} inset={NAV_INDICATOR_INSET} otherListIs="below" selectedValue={selectedValue} />
            {visibleGroups.map((group, groupIndex) => (
              <div key={group.labelKey ?? groupIndex}>
                {groupIndex > 0 && (
                  <div
                    aria-hidden="true"
                    className={mergeClasses(styles.sectionDivider, collapsed && styles.sectionDividerVisible)}
                  />
                )}
                {group.labelKey && (
                  <div
                    aria-hidden={collapsed || undefined}
                    className={mergeClasses(styles.sectionHeaderWrap, collapsed && styles.sectionHeaderWrapCollapsed)}
                  >
                    <NavSectionHeader>{t(group.labelKey)}</NavSectionHeader>
                  </div>
                )}
                <div className="grid gap-1">
                  {group.items.map(item => {
                    const Icon = item.icon;
                    return <SidebarLink
                      collapsed={collapsed}
                      icon={<Icon idPrefix={iconIdPrefix} />}
                      key={item.to}
                      label={t(item.labelKey)}
                      onNavigate={onNavigate}
                      pending={pendingValue === item.to}
                      to={item.to}
                    />;
                  })}
                </div>
              </div>
            ))}
          </div>
        </ScrollArea>
      </NavDrawerBody>
      {/* No rule above these. NavigationView's separator for this seam is
          authored collapsed and revealed only when the menu and the footer
          compete for the pane's height, which is an overflow affordance rather
          than a grouping rule.
          https://github.com/microsoft/microsoft-ui-xaml/blob/188f602b27cdb47572b28c380e9c087b02e1ccee/controls/dev/NavigationView/NavigationView.xaml#L375
          https://github.com/microsoft/microsoft-ui-xaml/blob/188f602b27cdb47572b28c380e9c087b02e1ccee/controls/dev/NavigationView/NavigationView.cpp#L1585-L1626 */}
      <NavDrawerFooter className="!bg-transparent !gap-y-1 !px-[10px] !py-3">
        <div className="grid gap-y-1 relative w-full" ref={footerRef}>
          <NavSelectionIndicator containerRef={footerRef} inset={NAV_INDICATOR_INSET} otherListIs="above" selectedValue={selectedValue} />
          <SidebarLink
            collapsed={collapsed}
            icon={<AccountIcon idPrefix={iconIdPrefix} />}
            label={user.username}
            onNavigate={onNavigate}
            pending={pendingValue === accountPage.to}
            to={accountPage.to}
          />
          {collapsed
            ? <Tooltip content={signOutLabel} positioning="after" relationship="label">{signOutItem}</Tooltip>
            : signOutItem}
        </div>
      </NavDrawerFooter>
    </NavDrawer>
    {logoutDialog.invocation && <ConfirmDialog
      open={logoutDialog.isOpen}
      actionLabel={t('auth.logout.action')}
      actionIntent="primary"
      key={logoutDialog.invocation.key}
      message={t('auth.logout.message')}
      onConfirm={() => { signOutConfirmed.current = true; logoutDialog.close(); }}
      onExited={() => { if (signOutConfirmed.current) void logout(); }}
      onOpenChange={open => { if (!open) logoutDialog.close(); }}
      title={t('auth.logout.title')}
    />}
  </>;
}
