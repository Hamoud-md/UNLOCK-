import { lazy, Suspense } from 'react';
import { AppShell } from './app/AppShell';
import { AuthProvider } from './app/auth';
import { useRoute } from './app/router';
import { WorkspaceProvider, useWorkspace } from './app/workspace';
import { AuthView } from './features/auth/AuthView';
import { HomeView } from './features/home/HomeView';
import { LabView } from './features/lab/LabView';
import { Landing } from './features/landing/Landing';
import { PlanView } from './features/plan/PlanView';
import { StudioView } from './features/studio/StudioView';
import { UniverseView } from './features/universe/UniverseView';
import { Spinner } from './components/ui';

const TourView = lazy(() => import('./features/tour/TourView'));

function Routes() {
  const route = useRoute();
  const ws = useWorkspace();
  if (route.view === 'landing') return <Landing />;
  if (route.view === 'tour')
    return (
      <Suspense fallback={<div className="grid min-h-dvh place-items-center"><Spinner label="Loading the interactive demo" /></div>}>
        <TourView />
      </Suspense>
    );
  if (route.view === 'auth') return <AuthView />;
  const needsWs = route.view !== 'home';
  return (
    <AppShell route={route}>
      {!needsWs || !ws.snapshot ? (
        <HomeView />
      ) : route.view === 'studio' ? (
        <StudioView />
      ) : route.view === 'universe' ? (
        <UniverseView />
      ) : route.view === 'lab' ? (
        <LabView />
      ) : (
        <PlanView />
      )}
    </AppShell>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <WorkspaceProvider>
        <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-50 focus:rounded-lg focus:bg-accent focus:px-3 focus:py-2 focus:text-bg">
          Skip to content
        </a>
        <div id="main">
          <Routes />
        </div>
      </WorkspaceProvider>
    </AuthProvider>
  );
}
