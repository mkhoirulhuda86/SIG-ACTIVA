'use client';

import { useEffect, useState } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import { WorkspaceRouteLoading } from './ui/workspace-route-loading';

export default function AuthGuard({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [isAuthenticated, setIsAuthenticated] = useState<boolean | null>(null);
  const [isChecking, setIsChecking] = useState(true);

  useEffect(() => {
    // Check authentication status
    const checkAuth = async () => {
      const localAuth = localStorage.getItem('isAuthenticated') === 'true';
      let serverAuth = false;

      try {
        const res = await fetch('/api/auth/me', { cache: 'no-store' });
        serverAuth = res.ok;
      } catch {
        serverAuth = false;
      }

      const auth = localAuth && serverAuth;
      if (localAuth && !serverAuth) {
        localStorage.removeItem('isAuthenticated');
      }

      setIsAuthenticated(auth);
      setIsChecking(false);

      // If not authenticated and not on login or register page, redirect immediately
      if (!auth && pathname !== '/login' && pathname !== '/register') {
        router.replace('/login');
      }
    };

    checkAuth();

    // Listen for storage changes (when login happens in another tab or component)
    const handleStorageChange = () => {
      checkAuth();
    };

    window.addEventListener('storage', handleStorageChange);

    return () => {
      window.removeEventListener('storage', handleStorageChange);
    };
  }, [pathname, router]);

  if (isChecking) {
    return <WorkspaceRouteLoading title="Memeriksa akses…" />;
  }

  // Don't render protected content if not authenticated
  if (!isAuthenticated && pathname !== '/login' && pathname !== '/register') {
    return null;
  }

  return <>{children}</>;
}
