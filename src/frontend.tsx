import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { AdminPage } from '@/pages/admin-page';
import { ListsPage } from '@/pages/lists-page';
import { SearchPage } from '@/pages/search-page';
import { WatchesPage } from '@/pages/watches-page';
import { usePathname } from '@/hooks/use-pathname';
import '@/index.css';

// The server answers every path with this page; the path picks what it shows. Most links between pages are plain
// links that load the document again; the account tabs (AccountLayout) switch in place with navigate().
const PAGES: Record<string, () => React.JSX.Element> = {
    '/lists': ListsPage,
    '/admin': AdminPage,
    '/watches': WatchesPage
};

function App() {
    const Page = PAGES[usePathname().replace(/\/+$/, '')] ?? SearchPage;
    return <Page />;
}

const elem = document.getElementById('root')!;
const app = (
    <StrictMode>
        <App />
    </StrictMode>
);

if (import.meta.hot) {
    // With hot module reloading, `import.meta.hot.data` is persisted.
    const root = (import.meta.hot.data.root ??= createRoot(elem));
    root.render(app);
} else {
    createRoot(elem).render(app);
}
