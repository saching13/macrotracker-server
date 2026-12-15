import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createRootRoute,
  createRoute,
  createRouter,
  Link,
  Outlet,
  RouterProvider,
  useRouterState,
} from '@tanstack/react-router';
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ApiError } from './api/client';
import { AuthProvider, useAuth } from './auth';
import { Icon, OrbLoader } from './components/ui';
import { DashboardPage } from './pages/Dashboard';
import { DiaryPage } from './pages/Diary';
import { useFitnessEnabled } from './pages/fitness/common';
import { ExerciseDetailPage, ExercisesPage } from './pages/fitness/Exercises';
import { FitnessSettingsPage } from './pages/fitness/FitnessSettings';
import { GymEditPage, GymsPage } from './pages/fitness/Gyms';
import { FitnessHomePage } from './pages/fitness/Home';
import { ImportPage } from './pages/fitness/Import';
import { MeasuresPage } from './pages/fitness/Measures';
import { ProgressPage, ReportPage } from './pages/fitness/Progress';
import { EditRoutinePage, NewRoutinePage } from './pages/fitness/RoutineEditor';
import { RoutinesPage } from './pages/fitness/Routines';
import { EditWorkoutPage, NewWorkoutPage } from './pages/fitness/WorkoutEditor';
import { WorkoutDetailPage, WorkoutsPage } from './pages/fitness/Workouts';
import { LoginPage } from './pages/Login';
import { RecipesPage } from './pages/Recipes';
import { SettingsPage } from './pages/Settings';
import { WeightPage } from './pages/Weight';
import './styles.css';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      // Don't hammer the server with requests that can't succeed.
      retry: (n, err) => n < 2 && !(err instanceof ApiError && err.status < 500),
    },
  },
});

const TABS = [
  { to: '/', label: 'Dashboard', icon: 'dashboard' },
  { to: '/diary', label: 'Diary', icon: 'diary' },
  { to: '/recipes', label: 'Recipes', icon: 'recipes' },
  { to: '/weight', label: 'Weight', icon: 'weight' },
  { to: '/fitness', label: 'Fitness', icon: 'fitness' },
  { to: '/settings', label: 'Settings', icon: 'settings' },
] as const;

const isCurrent = (to: string, path: string) =>
  to === '/' ? path === '/' : path === to || path.startsWith(`${to}/`);

function Shell() {
  const { session } = useAuth();
  const path = useRouterState({ select: (s) => s.location.pathname });
  const scrolled = useScrolled(48);
  if (session === undefined) return <OrbLoader message="Connecting…" />;
  if (session === null) return <LoginPage />;
  return <SignedIn path={path} scrolled={scrolled} />;
}

function SignedIn({ path, scrolled }: { path: string; scrolled: boolean }) {
  // The Fitness tab shows once the server says it has fitness (a 404 means FITNESS_ENABLED=false).
  const fitness = useFitnessEnabled();
  const tabs = TABS.filter((t) => t.to !== '/fitness' || fitness === true);
  const title = TABS.find((t) => isCurrent(t.to, path))?.label ?? 'MacroTracker';
  return (
    <>
      <header className={`nav-bar glass${scrolled ? ' scrolled' : ''}`}>
        <span className="title">{title}</span>
      </header>
      <main>
        <Outlet />
      </main>
      <nav className="tab-bar glass" aria-label="Sections">
        {tabs.map((t) => (
          <Link key={t.to} to={t.to} aria-current={isCurrent(t.to, path) ? 'page' : undefined}>
            <Icon name={t.icon} />
            {t.label}
          </Link>
        ))}
      </nav>
    </>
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

const root = createRootRoute({ component: Shell });
const routes = [
  createRoute({ getParentRoute: () => root, path: '/', component: DashboardPage }),
  createRoute({
    getParentRoute: () => root,
    path: '/diary',
    component: DiaryPage,
    validateSearch: (s: Record<string, unknown>): { date?: string } =>
      typeof s.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s.date) ? { date: s.date } : {},
  }),
  createRoute({ getParentRoute: () => root, path: '/recipes', component: RecipesPage }),
  createRoute({ getParentRoute: () => root, path: '/weight', component: WeightPage }),
  createRoute({ getParentRoute: () => root, path: '/settings', component: SettingsPage }),
];

/** Fitness pages, behind the server's FITNESS_ENABLED. */
function FitnessGate() {
  const enabled = useFitnessEnabled();
  if (enabled === undefined) return <OrbLoader message="Loading…" />;
  if (!enabled) return <p className="secondary">Fitness is switched off on this server.</p>;
  return <Outlet />;
}
const fitness = createRoute({ getParentRoute: () => root, path: '/fitness', component: FitnessGate });
const fitnessRoutes = [
  createRoute({ getParentRoute: () => fitness, path: '/', component: FitnessHomePage }),
  createRoute({ getParentRoute: () => fitness, path: '/workouts', component: WorkoutsPage }),
  createRoute({
    getParentRoute: () => fitness,
    path: '/workouts/new',
    component: NewWorkoutPage,
    validateSearch: (s: Record<string, unknown>): { routine?: string; date?: string; slot?: number } => {
      // The schedule slot the session fills (`slot` from schedule/next).
      const slot = typeof s.slot === 'string' && /^\d{1,7}$/.test(s.slot) ? Number(s.slot) : s.slot;
      return {
        ...(typeof s.routine === 'string' ? { routine: s.routine } : {}),
        ...(typeof s.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s.date) ? { date: s.date } : {}),
        ...(typeof slot === 'number' && Number.isInteger(slot) && slot >= 0 && slot <= 1_000_000
          ? { slot }
          : {}),
      };
    },
  }),
  createRoute({ getParentRoute: () => fitness, path: '/workouts/$id', component: WorkoutDetailPage }),
  createRoute({ getParentRoute: () => fitness, path: '/workouts/$id/edit', component: EditWorkoutPage }),
  createRoute({ getParentRoute: () => fitness, path: '/routines', component: RoutinesPage }),
  createRoute({ getParentRoute: () => fitness, path: '/routines/new', component: NewRoutinePage }),
  createRoute({ getParentRoute: () => fitness, path: '/routines/$id', component: EditRoutinePage }),
  createRoute({ getParentRoute: () => fitness, path: '/exercises', component: ExercisesPage }),
  createRoute({ getParentRoute: () => fitness, path: '/exercises/$id', component: ExerciseDetailPage }),
  createRoute({ getParentRoute: () => fitness, path: '/progress', component: ProgressPage }),
  createRoute({ getParentRoute: () => fitness, path: '/reports/$period/$date', component: ReportPage }),
  createRoute({ getParentRoute: () => fitness, path: '/measures', component: MeasuresPage }),
  createRoute({ getParentRoute: () => fitness, path: '/import', component: ImportPage }),
  createRoute({ getParentRoute: () => fitness, path: '/settings', component: FitnessSettingsPage }),
  createRoute({ getParentRoute: () => fitness, path: '/gyms', component: GymsPage }),
  createRoute({ getParentRoute: () => fitness, path: '/gyms/$id', component: GymEditPage }),
];
const router = createRouter({
  routeTree: root.addChildren([...routes, fitness.addChildren(fitnessRoutes)]),
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <RouterProvider router={router} />
      </AuthProvider>
    </QueryClientProvider>
  </StrictMode>,
);
