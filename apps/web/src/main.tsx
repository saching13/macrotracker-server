// First, so a page's own styles win over the shared ones.
import './styles.css';
import './ui/ui.css';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  type ParsedLocation,
  redirect,
  RouterProvider,
} from '@tanstack/react-router';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ApiError } from './api/client';
import { AuthProvider } from './auth';
import { OrbLoader } from './components/ui';
import { DashboardPage } from './pages/Dashboard';
import { DiaryPage } from './pages/Diary';
import { useFitnessEnabled } from './pages/fitness/common';
import { ExercisesPage } from './pages/fitness/Exercises';
import { FitnessSettingsPage } from './pages/fitness/FitnessSettings';
import { CalendarPage } from './pages/fitness/Calendar';
import { GymEditPage, GymsPage } from './pages/fitness/Gyms';
import { HistoryPage } from './pages/fitness/History';
import { ImportPage } from './pages/fitness/Import';
import { MeasuresPage } from './pages/fitness/Measures';
import { MusclesPage } from './pages/fitness/Muscles';
import { ProgressPage } from './pages/fitness/Progress';
import { ReportPage, ReportsPage } from './pages/fitness/Reports';
import { StatisticsPage } from './pages/fitness/Statistics';
import { EditRoutinePage, NewRoutinePage } from './pages/fitness/RoutineEditor';
import { SchedulePage } from './pages/fitness/Schedule';
import { WorkoutPage } from './pages/fitness/Workout';
import { EditWorkoutPage, NewWorkoutPage } from './pages/fitness/WorkoutEditor';
import { RecipesPage } from './pages/Recipes';
import { SettingsPage } from './pages/Settings';
import { SettingsSectionPage } from './pages/settings/SectionPage';
import { WeightPage } from './pages/Weight';
import { Shell } from './shell';
import { ListRow, Page, Section } from './ui';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      // Don't hammer the server with requests that can't succeed.
      retry: (n, err) => n < 2 && !(err instanceof ApiError && err.status < 500),
    },
  },
});

const root = createRootRoute({ component: Shell });
const macro = createRoute({ getParentRoute: () => root, path: '/macro' });
const macroRoutes = [
  createRoute({ getParentRoute: () => macro, path: '/', component: DashboardPage }),
  createRoute({
    getParentRoute: () => macro,
    path: '/diary',
    component: DiaryPage,
    validateSearch: (s: Record<string, unknown>): { date?: string } =>
      typeof s.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s.date) ? { date: s.date } : {},
  }),
  createRoute({ getParentRoute: () => macro, path: '/recipes', component: RecipesPage }),
  createRoute({ getParentRoute: () => macro, path: '/weight', component: WeightPage }),
  createRoute({ getParentRoute: () => macro, path: '/settings', component: SettingsPage }),
  createRoute({ getParentRoute: () => macro, path: '/settings/$section', component: SettingsSectionPage }),
];

/** Nutrition's addresses from before it moved to /macro, with their query and # part kept. */
const movedTo =
  (to: string) =>
  ({ location }: { location: ParsedLocation }) => {
    throw redirect({ to, search: location.search, hash: location.hash, replace: true });
  };
const moved = [
  createRoute({ getParentRoute: () => root, path: '/', beforeLoad: movedTo('/macro') }),
  createRoute({ getParentRoute: () => root, path: '/diary', beforeLoad: movedTo('/macro/diary') }),
  createRoute({ getParentRoute: () => root, path: '/recipes', beforeLoad: movedTo('/macro/recipes') }),
  createRoute({ getParentRoute: () => root, path: '/weight', beforeLoad: movedTo('/macro/weight') }),
  createRoute({ getParentRoute: () => root, path: '/settings', beforeLoad: movedTo('/macro/settings') }),
];

/** Fitness pages, behind the server's FITNESS_ENABLED. */
function FitnessGate() {
  const enabled = useFitnessEnabled();
  if (enabled === undefined) return <OrbLoader message="Loading…" />;
  if (!enabled) {
    return (
      <Page title="Fitness">
        <Section footer="Fitness is switched off on this server.">
          <ListRow title="Open MacroTracker" to="/macro" />
        </Section>
      </Page>
    );
  }
  return <Outlet />;
}
const fitness = createRoute({ getParentRoute: () => root, path: '/fitness', component: FitnessGate });
// One page for the list and a workout, so the list stays while the workout beside it changes.
const history = createRoute({ getParentRoute: () => fitness, id: 'history', component: HistoryPage });
const historyRoutes = [
  createRoute({ getParentRoute: () => history, path: '/workouts' }),
  createRoute({ getParentRoute: () => history, path: '/workouts/$id' }),
];
/** The exercises and one of them: one page, so the list stays when they're side by side. */
const library = createRoute({ getParentRoute: () => fitness, id: 'library', component: ExercisesPage });
const libraryRoutes = [
  createRoute({ getParentRoute: () => library, path: '/exercises' }),
  createRoute({ getParentRoute: () => library, path: '/exercises/$id' }),
];
const fitnessRoutes = [
  createRoute({ getParentRoute: () => fitness, path: '/', component: WorkoutPage }),
  createRoute({ getParentRoute: () => fitness, path: '/schedule', component: SchedulePage }),
  createRoute({ getParentRoute: () => fitness, path: '/calendar', component: CalendarPage }),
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
  createRoute({ getParentRoute: () => fitness, path: '/workouts/$id/edit', component: EditWorkoutPage }),
  // Routines moved to the Workout page.
  createRoute({ getParentRoute: () => fitness, path: '/routines', beforeLoad: movedTo('/fitness') }),
  createRoute({
    getParentRoute: () => fitness,
    path: '/routines/new',
    component: NewRoutinePage,
    validateSearch: (s: Record<string, unknown>): { folder?: string } =>
      typeof s.folder === 'string' ? { folder: s.folder } : {},
  }),
  createRoute({ getParentRoute: () => fitness, path: '/routines/$id', component: EditRoutinePage }),
  createRoute({
    getParentRoute: () => fitness,
    path: '/progress',
    component: ProgressPage,
    // The calendar was a part of this page.
    beforeLoad: ({ location }) => {
      if (location.hash === 'calendar') throw redirect({ to: '/fitness/calendar', replace: true });
    },
  }),
  createRoute({ getParentRoute: () => fitness, path: '/muscles', component: MusclesPage }),
  createRoute({ getParentRoute: () => fitness, path: '/statistics', component: StatisticsPage }),
  createRoute({ getParentRoute: () => fitness, path: '/reports', component: ReportsPage }),
  createRoute({ getParentRoute: () => fitness, path: '/reports/$period/$date', component: ReportPage }),
  createRoute({ getParentRoute: () => fitness, path: '/measures', component: MeasuresPage }),
  createRoute({
    getParentRoute: () => fitness,
    path: '/import',
    component: ImportPage,
    // The import being reviewed, so a reload doesn't lose it.
    validateSearch: (s: Record<string, unknown>): { job?: string } =>
      typeof s.job === 'string' ? { job: s.job } : {},
  }),
  createRoute({ getParentRoute: () => fitness, path: '/settings', component: FitnessSettingsPage }),
  createRoute({ getParentRoute: () => fitness, path: '/settings/$section', component: SettingsSectionPage }),
  createRoute({ getParentRoute: () => fitness, path: '/gyms', component: GymsPage }),
  createRoute({ getParentRoute: () => fitness, path: '/gyms/$id', component: GymEditPage }),
];
const router = createRouter({
  // Back returns to the same place in a list.
  scrollRestoration: true,
  routeTree: root.addChildren([
    ...moved,
    macro.addChildren(macroRoutes),
    fitness.addChildren([
      history.addChildren(historyRoutes),
      library.addChildren(libraryRoutes),
      ...fitnessRoutes,
    ]),
  ]),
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
