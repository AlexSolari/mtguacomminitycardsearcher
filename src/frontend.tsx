import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { AdminPage } from '@/pages/admin-page';
import { ListsPage } from '@/pages/lists-page';
import { SearchPage } from '@/pages/search-page';
import { WatchesPage } from '@/pages/watches-page';
import '@/index.css';

// The server answers every path with this page; the path picks what it shows. Pages link to each other with
// plain links, so there's no client-side routing to keep in step.
const PAGES: Record<string, () => React.JSX.Element> = {
    '/lists': ListsPage,
    '/admin': AdminPage,
    '/watches': WatchesPage
};
const Page = PAGES[location.pathname.replace(/\/+$/, '')] ?? SearchPage;

const elem = document.getElementById('root')!;
const app = (
    <StrictMode>
        <Page />
    </StrictMode>
);

if (import.meta.hot) {
    // With hot module reloading, `import.meta.hot.data` is persisted.
    const root = (import.meta.hot.data.root ??= createRoot(elem));
    root.render(app);
} else {
    createRoot(elem).render(app);
}
