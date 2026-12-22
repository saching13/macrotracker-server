import { Link, Outlet, useNavigate, useRouterState } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { useAuth } from './auth';
import { Icon, OrbLoader } from './components/ui';
import { LoginPage } from './pages/Login';
import { BarSlots, ConfirmProvider, Menu, useConfirm } from './ui';
import { DISCARD, hasUnsaved } from './ui/Editor';

/**
 * The two areas, like the two phone apps: /macro has only nutrition and
 * /fitness only fitness. Neither lists the other's pages. `also` names pages
 * that belong to a place but live at another address.
 */
export const AREAS = {
  macro: {
    name: 'MacroTracker',
    settings: '/macro/settings',
    settingsAlso: [],
    places: [
      { to: '/macro', label: 'Dashboard', icon: 'dashboard', also: [] },
      { to: '/macro/diary', label: 'Diary', icon: 'diary', also: [] },
      { to: '/macro/recipes', label: 'Recipes', icon: 'recipes', also: [] },
      { to: '/macro/weight', label: 'Weight', icon: 'weight', also: [] },
    ],
  },
  fitness: {
    name: 'MacroTracker Fitness',
    settings: '/fitness/settings',
    settingsAlso: ['/fitness/gyms', '/fitness/import'],
    places: [
      { to: '/fitness', label: 'Workout', icon: 'fitness', also: ['/fitness/routines', '/fitness/schedule'] },
      { to: '/fitness/workouts', label: 'History', icon: 'history', also: ['/fitness/calendar'] },
      { to: '/fitness/exercises', label: 'Exercises', icon: 'exercises', also: [] },
      {
        to: '/fitness/progress',
        label: 'Progress',
        icon: 'progress',
        also: ['/fitness/muscles', '/fitness/statistics', '/fitness/reports', '/fitness/measures'],
      },
    ],
  },
} as const;

export type Area = keyof typeof AREAS;

const under = (path: string, base: string) => path === base || path.startsWith(`${base}/`);

function usePath(): string {
  return useRouterState({ select: (s) => s.location.pathname.replace(/(.)\/$/, '$1') });
}

export function useArea(): Area {
  return under(usePath(), '/fitness') ? 'fitness' : 'macro';
}

export function Shell() {
  const { session } = useAuth();
  const area = AREAS[useArea()];
  if (session === undefined) return <OrbLoader message="Connecting…" />;
  if (session === null) return <LoginPage areaName={area.name} />;
  // Inside the session, so signing out also drops an open question.
  return (
    <ConfirmProvider>
      <SignedIn />
    </ConfirmProvider>
  );
}

function SignedIn() {
  const path = usePath();
  const key = useArea();
  const area = AREAS[key];
  const scrolled = useScrolled(48);
  // Where an editor puts its Cancel and Save.
  const [start, setStart] = useState<HTMLElement | null>(null);
  const [end, setEnd] = useState<HTMLElement | null>(null);
  const current = area.places.find(
    (p) => (p.to === `/${key}` ? path === p.to : under(path, p.to)) || p.also.some((a) => under(path, a)),
  );
  const title =
    current?.label ??
    ([area.settings, ...area.settingsAlso].some((s) => under(path, s)) ? 'Settings' : area.name);
  useEffect(() => {
    document.title = `${title} · ${area.name}`;
  }, [title, area.name]);
  return (
    <div className="shell">
      <nav className="sections glass" aria-label="Sections">
        <span className="area-name">{area.name}</span>
        {area.places.map((p) => (
          <Link
            key={p.to}
            to={p.to}
            activeOptions={{ exact: true }}
            aria-current={p === current ? 'page' : undefined}
          >
            <Icon name={p.icon} />
            <span>{p.label}</span>
          </Link>
        ))}
      </nav>
      <div className="page">
        <header className={`nav-bar glass${scrolled ? ' scrolled' : ''}`}>
          <span className="bar-slot" ref={setStart} />
          <span className="title" aria-hidden="true">
            {title}
          </span>
          <span className="bar-slot" ref={setEnd} />
          <ProfileButton settings={area.settings} />
        </header>
        <main>
          <BarSlots value={{ start, end }}>
            <Outlet />
          </BarSlots>
        </main>
      </div>
    </div>
  );
}

/** The account's initial at the top right: who is signed in, Settings and Sign Out. */
function ProfileButton({ settings }: { settings: (typeof AREAS)[Area]['settings'] }) {
  const { session, signOut } = useAuth();
  const navigate = useNavigate();
  const confirm = useConfirm();
  const user = session!.user;
  const name = user.display_name?.trim();
  const leave = async () => {
    if (!hasUnsaved() || (await confirm({ ...DISCARD, action: 'Discard and Sign Out' }))) await signOut();
  };
  return (
    <Menu
      label="Account"
      className="profile-button"
      header={
        <>
          {name && <div className="menu-name">{name}</div>}
          <div className="secondary small">{user.email}</div>
        </>
      }
      items={[
        { label: 'Settings', onPress: () => void navigate({ to: settings }) },
        { label: 'Sign Out', destructive: true, onPress: () => void leave() },
      ]}
    >
      {[...(name || user.email)][0]!.toUpperCase()}
    </Menu>
  );
}

function useScrolled(past: number): boolean {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > past);
    on();
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, [past]);
  return scrolled;
}
