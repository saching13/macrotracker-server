import { useParams } from '@tanstack/react-router';
import type { ComponentType } from 'react';
import { useAuth } from '../../auth';
import { useArea } from '../../shell';
import { Page } from '../../ui';
import { ConnectionsPage, DevicesPage } from './Devices';
import { PasswordPage } from './Password';
import { PeoplePage } from './People';
import { settingsPath } from './shared';
import { TokensPage } from './Tokens';
import { WebhooksPage } from './Webhooks';

const PAGES: Record<string, { title: string; body: ComponentType; admin?: boolean }> = {
  password: { title: 'Password', body: PasswordPage },
  devices: { title: 'Signed-In Devices', body: DevicesPage },
  tokens: { title: 'Access Tokens', body: TokensPage },
  connections: { title: 'Connected Apps', body: ConnectionsPage },
  webhooks: { title: 'Webhooks', body: WebhooksPage },
  people: { title: 'People on This Server', body: PeoplePage, admin: true },
};

/** One of the account's pages (`/macro/settings/devices`), opened from Settings in either area. */
export function SettingsSectionPage() {
  const { section } = useParams({ strict: false }) as { section: string };
  const { session } = useAuth();
  const back = { to: settingsPath(useArea()), label: 'Settings' };
  const page = Object.hasOwn(PAGES, section) ? PAGES[section] : undefined;
  if (!page || (page.admin && session!.user.role !== 'admin')) {
    return (
      <Page title="Not Found" back={back}>
        <p>There’s no such settings page.</p>
      </Page>
    );
  }
  const Body = page.body;
  return (
    <Page title={page.title} back={back} narrow>
      <Body />
    </Page>
  );
}
