/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { lazy, Suspense } from 'react';

const LoopaApp = lazy(() => import('./loopa/App'));
const CompanionApp = lazy(() => import('./loopa/companion/CompanionApp'));

function isCompanionRoute(): boolean {
  if (typeof window === 'undefined') return false;
  const pathname = window.location.pathname.replace(/\/+$/, '');
  if (pathname === '/companion') return true;
  const params = new URLSearchParams(window.location.search);
  return params.has('companion') || (params.has('session') && params.has('token'));
}

function LoadingScreen() {
  return <div className="loopa-loading" aria-label="Cargando LOOPA" />;
}

export default function App() {
  const companionMode = isCompanionRoute();
  return (
    <Suspense fallback={<LoadingScreen />}>
      {companionMode ? <CompanionApp /> : <LoopaApp />}
    </Suspense>
  );
}
