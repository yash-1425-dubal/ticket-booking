'use client';

import { useEffect } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import { useAuth } from '@/lib/auth-context';

const PUBLIC_EXACT_PATHS = new Set([
  '/',
  '/movies',
  '/login',
  '/register',
  '/forgot-password',
  '/verify-email',
]);

function isPublicPath(pathname: string) {
  return PUBLIC_EXACT_PATHS.has(pathname)
    || pathname.startsWith('/reset-password/')
    || pathname.startsWith('/verify-email/')
    || /^\/movies\/[^/]+$/.test(pathname)
    || /^\/movies\/scraper\/[^/]+$/.test(pathname);
}

export default function AuthGuard({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (loading) return;
    if (!user && !isPublicPath(pathname)) {
      const currentPath = `${pathname}${window.location.search}`;
      router.replace(`/login?redirect=${encodeURIComponent(currentPath)}`);
    }
    if (user && isPublicPath(pathname) && !pathname.startsWith('/reset-password/') && pathname !== '/verify-email') {
      router.replace('/movies');
    }
  }, [user, loading, pathname, router]);

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <div className="text-center">
          <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-primary mx-auto mb-4" />
          <p className="text-gray-500">Loading...</p>
        </div>
      </div>
    );
  }

  if (!user && !isPublicPath(pathname)) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <div className="text-center">
          <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-primary mx-auto mb-4" />
          <p className="text-gray-500">Redirecting to login...</p>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
