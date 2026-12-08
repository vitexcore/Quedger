import { useEffect, useRef, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { Sidebar } from './Sidebar.tsx';
import { Topbar } from './Topbar.tsx';
import { Modal } from '../ui/Modal.tsx';

export function AppLayout() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [scrollProgress, setScrollProgress] = useState(0);
  const mainRef = useRef<HTMLElement>(null);
  const location = useLocation();

  useEffect(() => {
    const main = mainRef.current;
    if (!main) return;
    main.scrollTop = 0;
    const updateProgress = () => {
      const scrollable = main.scrollHeight - main.clientHeight;
      setScrollProgress(scrollable > 0 ? (main.scrollTop / scrollable) * 100 : 0);
    };
    updateProgress();
    main.addEventListener('scroll', updateProgress, { passive: true });
    window.addEventListener('resize', updateProgress);
    return () => {
      main.removeEventListener('scroll', updateProgress);
      window.removeEventListener('resize', updateProgress);
    };
  }, [location.pathname]);

  return (
    <div className="flex h-screen overflow-hidden bg-surface-subtle dark:bg-slate-950">
      <Sidebar isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)} onHelpOpen={() => setHelpOpen(true)} />

      <div className="flex flex-1 flex-col overflow-hidden">
        <Topbar
          onMenuClick={() => setSidebarOpen((prev) => !prev)}
          sidebarOpen={sidebarOpen}
        />

        <main
          ref={mainRef}
          id="main-content"
          className="flex-1 overflow-y-auto"
          tabIndex={-1}
        >
          {/* Content wrapper — constrained width, consistent page padding */}
          <div className="mx-auto w-full max-w-screen-xl px-4 py-5 lg:px-8 lg:py-6">
            <Outlet />
          </div>
        </main>
      </div>
      <div className="scroll-progress" aria-hidden="true" style={{ width: `${scrollProgress}%` }} />
      <div className="fixed bottom-5 right-5 z-20 flex flex-col items-end gap-2 print:hidden">
        {scrollProgress > 8 && (
          <button type="button" className="btn-ghost shadow-card" onClick={() => mainRef.current?.scrollTo({ top: 0, behavior: 'smooth' })} aria-label="Scroll back to top">
            <span aria-hidden="true">↑</span><span className="hidden sm:inline">Back to top</span>
          </button>
        )}
      </div>
      <Modal open={helpOpen} onClose={() => setHelpOpen(false)} title="Help & common questions" size="lg">
        <div className="space-y-3">
          <details className="faq-item" open>
            <summary>Are Quedger payments real?</summary>
            <p>Payments use Paystack test mode. No real funds are transferred.</p>
          </details>
          <details className="faq-item">
            <summary>Can the AI assistant change my store?</summary>
            <p>No. It can explain verified sales and inventory information, but it cannot edit products, place orders, or change payment status.</p>
          </details>
          <details className="faq-item">
            <summary>How do I get help with my store account?</summary>
            <p>Contact your organization administrator for account support. A direct support email is not configured.</p>
          </details>
        </div>
      </Modal>
    </div>
  );
}
