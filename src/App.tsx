import { useCallback, useEffect, useState } from 'react';
import { Layout } from './components/Layout';
import { ApplicationsPage } from './pages/ApplicationsPage';
import { ArchitecturePage } from './pages/ArchitecturePage';
import { DataPipelinePage } from './pages/DataPipelinePage';
import { ExplorerPage } from './pages/ExplorerPage';
import { ExportPage } from './pages/ExportPage';
import { LandingPage } from './pages/LandingPage';
import { ValidationPage } from './pages/ValidationPage';
import { api } from './services/api';
import type { DataStatusResponse, PageId } from './types/ocean';

export default function App() {
  const [activePage, setActivePage] = useState<PageId>('landing');
  const [isDark, setIsDark] = useState<boolean>(true);
  const [dataStatus, setDataStatus] = useState<DataStatusResponse | null>(null);

  useEffect(() => {
    const root = document.documentElement;
    if (isDark) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [isDark]);

  const refreshDataStatus = useCallback(async () => {
    const res = await api.getDataStatus();
    if (res.ok) {
      setDataStatus(res.data);
    }
  }, []);

  useEffect(() => {
    refreshDataStatus();
  }, [refreshDataStatus]);

  return (
    <Layout
      activePage={activePage}
      onNavigate={setActivePage}
      isDark={isDark}
      onToggleTheme={() => setIsDark((d) => !d)}
      dataStatus={dataStatus}
    >
      {activePage === 'landing' && (
        <LandingPage onNavigate={setActivePage} dataStatus={dataStatus} />
      )}
      {activePage === 'explorer' && (
        <ExplorerPage isDark={isDark} dataStatus={dataStatus} onNavigate={setActivePage} />
      )}
      {activePage === 'validation' && (
        <ValidationPage isDark={isDark} dataStatus={dataStatus} onNavigate={setActivePage} />
      )}
      {activePage === 'architecture' && <ArchitecturePage />}
      {activePage === 'applications' && (
        <ApplicationsPage isDark={isDark} dataStatus={dataStatus} onNavigate={setActivePage} />
      )}
      {activePage === 'data' && (
        <DataPipelinePage dataStatus={dataStatus} onRefreshStatus={refreshDataStatus} />
      )}
      {activePage === 'export' && (
        <ExportPage dataStatus={dataStatus} onNavigate={setActivePage} />
      )}
    </Layout>
  );
}
